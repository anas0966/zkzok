/**
 * Product import (Figma 66, with the steps designed for P2-10: 66a upload, 66c review, 66d
 * importing, 66e result). The import's id is in the address (`?id=`), so a refresh or a link
 * returns to the same step; the import itself runs as a background job, so the person can
 * leave and come back.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import {
  IMPORT_FIELDS,
  IMPORT_LIMITS,
  readImportFileType,
  type ImportField,
  type ImportIssueCode,
} from '@zkzok/core/imports/rules';
import { formatNumber } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Icon,
  Progress,
  Radio,
  RadioGroup,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  mergeClassNames,
} from '@zkzok/ui';
import { useEffect, useId, useRef, useState } from 'react';
import { buildProductQueryKey, useCatalogStoreAccess } from './catalog-shared.tsx';
import { downloadCsvFile } from './csv.ts';
import { FilterSelect } from './filter-select.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import {
  cancelImportJob,
  fetchImportJob,
  fetchImportRecord,
  startImportJob,
  submitImportChoices,
  uploadImportFile,
  type ImportJobRecord,
  type ProductImportRecord,
} from './import-api.ts';
import {
  buildImportTemplateCsv,
  buildIssuesCsv,
  listFreeFields,
  readColumnMatch,
  readImportStep,
  type ImportStep,
} from './import-form.ts';
import type { ProductCatalog } from './messages.ts';
import { SwitchRow } from './product-editor/cards.tsx';
import { ProductMessages } from './product-messages.tsx';
import { readStoreIdParam } from './products-page.tsx';
import { readImportSearch } from './search.ts';
import { buildInventoryQueryKey, fetchStockLocationList } from './stock-api.ts';

/** The admin translator of the products section. */
type Translate = ReturnType<typeof useI18n<ProductCatalog>>['t'];

/** The select value meaning "not imported" (a select item cannot be empty). */
const SKIP_VALUE = '\u0000';

/** The platforms whose exports are recognised, as the "Import from" card offers them. */
const SOURCES = ['csv', 'shopify', 'woocommerce', 'salla'] as const;
type SourceChoice = (typeof SOURCES)[number];

/** How often a running import's job is read, in milliseconds. */
const JOB_REFRESH_MS = 2_000;

/** The options before the person changes them (Figma 66: update on, draft on). */
interface ImportOptionsForm {
  readonly updateExisting: boolean;
  readonly asDraft: boolean;
  /** A location id, or `SKIP_VALUE` for no stock. */
  readonly location: string;
}

/**
 * Names a refused request in the admin's language.
 *
 * @param t - The translator.
 * @param error - What the request threw.
 * @param fallback - The message for anything else.
 * @returns The message.
 */
function describeImportError(t: Translate, error: unknown, fallback: string): string {
  if (error instanceof GraphqlRequestError && error.code === 'INVALID_FILE' && error.field) {
    const key = `admin.import.error.file.${error.field}`;
    return t(key as Parameters<Translate>[0]);
  }
  return fallback;
}

/**
 * Formats a byte count for the file card ("1.2 MB").
 *
 * @param locale - The admin's language.
 * @param bytes - The size.
 * @returns The size with its unit.
 */
function formatFileSize(locale: Parameters<typeof formatNumber>[0], bytes: number): string {
  return bytes >= 1_000_000
    ? `${formatNumber(locale, Math.round(bytes / 100_000) / 10)} MB`
    : `${formatNumber(locale, Math.max(1, Math.round(bytes / 1_000)))} KB`;
}

/**
 * The three steps across the top (66): done, current, or next.
 *
 * @param props - The current step.
 * @param props.step - The step.
 * @returns The steps.
 */
function ImportSteps({ step }: { readonly step: ImportStep }): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const current = { upload: 1, map: 2, review: 3, importing: 4, done: 4 }[step];
  const names = ['upload', 'map', 'review'] as const;
  return (
    <ol className="flex flex-wrap items-center gap-3" aria-label={t('admin.import.steps')}>
      {names.map((name, index) => {
        const number = index + 1;
        const state = number < current ? 'done' : number === current ? 'current' : 'next';
        return (
          <li
            key={name}
            className="flex items-center gap-3"
            aria-current={state === 'current' ? 'step' : undefined}
          >
            {index > 0 && (
              <span
                aria-hidden="true"
                className={mergeClassNames(
                  'h-px w-10 sm:w-16',
                  state === 'next' ? 'bg-border' : 'bg-foreground',
                )}
              />
            )}
            <span
              className={mergeClassNames(
                'flex size-7 items-center justify-center rounded-full text-label-small',
                state === 'next'
                  ? 'border border-border text-muted-foreground'
                  : 'bg-primary text-primary-foreground',
              )}
            >
              {state === 'done' ? <Icon name="check" size={14} /> : number}
            </span>
            <span
              className={
                state === 'next' ? 'text-body-default text-muted-foreground' : 'text-label-default'
              }
            >
              {t(`admin.import.step.${name}`)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The upload card (66a): a drop zone and a file button, with the template link.
 *
 * @param props - The store, and what to do once the file is scanned.
 * @returns The card.
 */
function UploadCard({
  storeId,
  onScanned,
}: {
  readonly storeId: string;
  readonly onScanned: (record: ProductImportRecord) => void;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const input = useRef<HTMLInputElement>(null);
  const [share, setShare] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: (file: File) => uploadImportFile(storeId, file, setShare),
    onSuccess: onScanned,
    onError: (error) => {
      setShare(null);
      setProblem(describeImportError(t, error, t('admin.import.error.upload')));
    },
  });

  /**
   * Checks a chosen file's type and size, then uploads it.
   *
   * @param file - The file, if any.
   */
  function sendFile(file: File | undefined): void {
    if (!file) return;
    if (!readImportFileType(file.name)) {
      setProblem(t('admin.import.error.fileType'));
      return;
    }
    if (file.size > IMPORT_LIMITS.maxBytes) {
      setProblem(t('admin.import.error.tooLarge'));
      return;
    }
    setProblem(null);
    setShare(0);
    upload.mutate(file);
  }

  return (
    <Card>
      <CardHeader
        title={t('admin.import.upload.title')}
        description={t('admin.import.upload.description')}
      />
      <CardContent className="flex flex-col gap-4">
        <div
          className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-10 text-center"
          onDragOver={(event) => {
            event.preventDefault();
          }}
          onDrop={(event) => {
            event.preventDefault();
            sendFile(event.dataTransfer.files[0]);
          }}
        >
          <span className="flex size-10 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <Icon name="file" size={18} />
          </span>
          <span className="text-label-default">{t('admin.import.upload.drop')}</span>
          <span className="text-body-small text-muted-foreground">
            {t('admin.import.upload.hint')}
          </span>
          {share === null ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                input.current?.click();
              }}
            >
              {t('admin.import.upload.choose')}
            </Button>
          ) : (
            <span className="text-body-small" role="status">
              {share < 1
                ? t('admin.import.upload.sending', { percent: Math.round(share * 100) })
                : t('admin.import.upload.reading')}
            </span>
          )}
          <input
            ref={input}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-label={t('admin.import.upload.choose')}
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              sendFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </div>
        {problem && <Alert variant="destructive" title={problem} />}
        <p className="text-body-small text-muted-foreground">{t('admin.import.upload.note')}</p>
        <button
          type="button"
          className="self-start text-label-default underline underline-offset-4"
          onClick={() => {
            downloadCsvFile('products-template.csv', buildImportTemplateCsv());
          }}
        >
          {t('admin.import.upload.template')}
        </button>
      </CardContent>
    </Card>
  );
}

/**
 * The chosen file (66): name, rows, size, recognised format, and a way to start over.
 *
 * @param props - The import, and what "Replace" does.
 * @returns The card.
 */
function FileCard({
  record,
  onReplace,
}: {
  readonly record: ProductImportRecord;
  readonly onReplace: (() => void) | null;
}): React.JSX.Element {
  const { t, locale } = useI18n<ProductCatalog>();
  return (
    <Card>
      <CardContent className="flex items-center gap-3 pt-6">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Icon name="file" size={18} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <bdi className="truncate text-label-default">{record.fileName}</bdi>
          <span className="text-body-small text-muted-foreground">
            {t('admin.import.file.summary', {
              rows: record.rowCount ?? 0,
              size: formatFileSize(locale, record.byteSize),
              source: t(`admin.import.source.${record.source ?? 'generic'}`),
            })}
          </span>
        </span>
        {onReplace && (
          <Button type="button" variant="outline" onClick={onReplace}>
            {t('admin.import.file.replace')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The mapping card (66): each column's header, sample and field, with how sure the match is.
 *
 * @param props - The import, the mapping being edited, the scan's suggestion, and changes.
 * @returns The card.
 */
function MappingCard({
  record,
  mapping,
  suggested,
  onChange,
}: {
  readonly record: ProductImportRecord;
  readonly mapping: readonly (ImportField | null)[];
  readonly suggested: readonly (ImportField | null)[];
  readonly onChange: (mapping: (ImportField | null)[]) => void;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const matched = mapping.filter((field) => field !== null).length;
  const badges = { matched: 'success', check: 'warning', skipped: 'outline' } as const;
  return (
    <Card>
      <CardHeader
        title={t('admin.import.map.title')}
        description={t('admin.import.map.summary', { matched, total: mapping.length })}
      />
      <CardContent>
        <Table label={t('admin.import.map.title')}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('admin.import.map.column')}</TableHead>
              <TableHead>{t('admin.import.map.sample')}</TableHead>
              <TableHead>{t('admin.import.map.mapsTo')}</TableHead>
              <TableHead>
                <span className="sr-only">{t('admin.import.match.matched')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {record.columns.map((column, index) => {
              const field = mapping[index] ?? null;
              const match = readColumnMatch(field, suggested[index] ?? null);
              return (
                <TableRow key={`${String(index)}:${column.name}`}>
                  <TableCell className="text-label-default">
                    <bdi>{column.name}</bdi>
                  </TableCell>
                  <TableCell className="max-w-48 truncate text-body-small text-muted-foreground">
                    <bdi>{column.samples[0] ?? '—'}</bdi>
                  </TableCell>
                  <TableCell>
                    <FilterSelect
                      className="w-52"
                      label={t('admin.import.map.fieldOf', { column: column.name })}
                      value={field ?? SKIP_VALUE}
                      options={[
                        [SKIP_VALUE, t('admin.import.map.skip')],
                        ...listFreeFields(mapping, index, IMPORT_FIELDS).map(
                          (option): [string, string] => [
                            option,
                            t(`admin.import.fields.${option}`),
                          ],
                        ),
                      ]}
                      onChange={(value) => {
                        const next = [...mapping];
                        next[index] = value === SKIP_VALUE ? null : (value as ImportField);
                        onChange(next);
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={badges[match]}
                      {...(match === 'matched' ? { icon: 'check' as const } : {})}
                    >
                      {t(`admin.import.match.${match}`)}
                    </Badge>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/**
 * The problems found, by row: what and what happens (66c, 66e).
 *
 * @param props - The problems and their title.
 * @returns The table, or a note when there are none.
 */
function IssuesTable({
  issues,
  title,
}: {
  readonly issues: ProductImportRecord['issues'];
  readonly title: string;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  if (issues.length === 0) {
    return <p className="text-body-small text-muted-foreground">{t('admin.import.review.none')}</p>;
  }
  return (
    <Table label={title}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('admin.import.issues.row')}</TableHead>
          <TableHead>{t('admin.import.issues.problem')}</TableHead>
          <TableHead>{t('admin.import.issues.outcome')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {issues.map((issue) => (
          <TableRow key={`${String(issue.row)}:${issue.code}:${issue.value ?? ''}`}>
            <TableCell className="text-label-default">
              {t('admin.import.issues.rowNumber', { row: issue.row })}
            </TableCell>
            <TableCell className="text-body-small">
              {t(`admin.import.issue.${issue.code}`)}
              {issue.value && (
                <bdi className="block truncate text-muted-foreground" dir="ltr">
                  {issue.value}
                </bdi>
              )}
            </TableCell>
            <TableCell>
              <Badge variant={issue.skipped ? 'warning' : 'secondary'}>
                {issue.skipped
                  ? t('admin.import.issues.skipped')
                  : t('admin.import.issues.partial')}
              </Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * Counts in tiles, as the review and result show them.
 *
 * @param props - The labels and numbers.
 * @returns The tiles.
 */
function CountTiles({
  items,
}: {
  readonly items: readonly (readonly [string, number])[];
}): React.JSX.Element {
  const { locale } = useI18n<ProductCatalog>();
  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      {items.map(([label, value]) => (
        <div key={label} className="flex flex-col gap-1 rounded-lg border border-border px-4 py-3">
          <dt className="text-body-small text-muted-foreground">{label}</dt>
          <dd className="text-heading-h4 tabular-nums">{formatNumber(locale, value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The review card (66c): what will happen, and the warnings.
 *
 * @param props - The import (previewed).
 * @returns The card.
 */
function ReviewCard({ record }: { readonly record: ProductImportRecord }): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const counts = record.counts;
  const more = record.issueCount - record.issues.length;
  return (
    <Card>
      <CardHeader
        title={t('admin.import.review.title')}
        description={t('admin.import.review.description')}
      />
      <CardContent className="flex flex-col gap-4">
        <CountTiles
          items={[
            [t('admin.import.review.create'), counts?.create ?? 0],
            [t('admin.import.review.update'), counts?.update ?? 0],
            [t('admin.import.review.skip'), counts?.skip ?? 0],
          ]}
        />
        <h3 className="text-label-default">{t('admin.import.review.warnings')}</h3>
        <IssuesTable issues={record.issues} title={t('admin.import.review.warnings')} />
        {more > 0 && (
          <p className="text-body-small text-muted-foreground">
            {t('admin.import.review.more', { count: more })}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The progress card (66d): products done of the total, and a way to cancel.
 *
 * @param props - The job, and how to cancel it.
 * @returns The card.
 */
function ProgressCard({
  job,
  canCancel,
  cancelling,
  onCancel,
}: {
  readonly job: ImportJobRecord | undefined;
  readonly canCancel: boolean;
  readonly cancelling: boolean;
  readonly onCancel: () => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<ProductCatalog>();
  const done = job?.progressDone ?? 0;
  const total = job?.progressTotal ?? 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <Card>
      <CardHeader
        title={t('admin.import.progress.title')}
        description={t('admin.import.progress.description')}
      >
        <Badge variant="info" className="self-start">
          {t('admin.import.progress.running')}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 text-body-small">
          <span className="text-label-default">
            {t('admin.import.progress.count', {
              done: formatNumber(locale, done),
              total: formatNumber(locale, total),
            })}
          </span>
          <span className="tabular-nums">{formatNumber(locale, percent)}%</span>
        </div>
        <Progress value={percent} aria-label={t('admin.import.progress.label')} />
        {canCancel && (
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={cancelling}
            onClick={onCancel}
          >
            {t('admin.import.progress.cancel')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The result card (66e): how the import ended, counts, the skipped rows and their report.
 *
 * @param props - The store, the import and its job.
 * @returns The card.
 */
function ResultCard({
  storeId,
  record,
  job,
  onAnother,
}: {
  readonly storeId: string;
  readonly record: ProductImportRecord;
  readonly job: ImportJobRecord | undefined;
  readonly onAnother: () => void;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const count = (name: string) => job?.counts.find((entry) => entry.name === name)?.value ?? 0;
  const ended = job?.status ?? 'succeeded';
  const skippedRows = record.issues.filter((issue) => issue.skipped);
  const heading =
    ended === 'cancelled'
      ? t('admin.import.done.cancelledTitle')
      : ended === 'failed'
        ? t('admin.import.done.failedTitle')
        : t('admin.import.done.title');
  const badge =
    ended === 'cancelled' ? (
      <Badge variant="secondary" className="self-start">
        {t('admin.import.done.cancelledBadge')}
      </Badge>
    ) : ended === 'failed' ? (
      <Badge variant="destructive" className="self-start">
        {t('admin.import.done.failedBadge')}
      </Badge>
    ) : (
      <Badge variant="success" className="self-start">
        {t('admin.import.done.badge')}
      </Badge>
    );
  return (
    <Card>
      <CardHeader
        title={heading}
        description={
          ended === 'succeeded'
            ? t('admin.import.done.description')
            : t('admin.import.done.failedDescription')
        }
      >
        {badge}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <CountTiles
          items={[
            [t('admin.import.done.created'), count('created')],
            [t('admin.import.done.updated'), count('updated')],
            [t('admin.import.done.skipped'), (record.counts?.skip ?? 0) + count('failed')],
          ]}
        />
        <h3 className="text-label-default">{t('admin.import.done.skippedRows')}</h3>
        <IssuesTable issues={skippedRows} title={t('admin.import.done.skippedRows')} />
        <div className="flex flex-wrap gap-2">
          {skippedRows.length > 0 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                downloadCsvFile(
                  t('admin.import.done.reportName'),
                  buildIssuesCsv(
                    [
                      t('admin.import.issues.row'),
                      t('admin.import.issues.problem'),
                      t('admin.import.map.sample'),
                    ],
                    skippedRows,
                    (code: ImportIssueCode) => t(`admin.import.issue.${code}`),
                  ),
                );
              }}
            >
              {t('admin.import.done.download')}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onAnother}>
            {t('admin.import.done.another')}
          </Button>
          <Button icon="arrowR" asChild>
            <Link to="/s/$storeId/products" params={{ storeId }}>
              {t('admin.import.done.products')}
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * "Import from" (66): the platform the file comes from, with how to export from it.
 * Another store of the account comes later (phase 8).
 *
 * @param props - The choice and its change.
 * @returns The card.
 */
function SourceCard({
  source,
  onChange,
}: {
  readonly source: SourceChoice;
  readonly onChange: (source: SourceChoice) => void;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const otherId = useId();
  return (
    <Card>
      <CardHeader title={t('admin.import.from.title')} />
      <CardContent className="flex flex-col gap-3">
        <RadioGroup
          value={source}
          aria-label={t('admin.import.from.title')}
          onValueChange={(value) => {
            onChange(value as SourceChoice);
          }}
        >
          {SOURCES.map((value) => (
            <Radio key={value} value={value} label={t(`admin.import.source.${value}`)} />
          ))}
        </RadioGroup>
        <p className="flex items-center gap-2 text-body-default text-muted-foreground" id={otherId}>
          <span aria-hidden="true" className="size-4 rounded-full border border-border" />
          {t('admin.import.source.otherStore')}
          <Badge variant="outline">{t('admin.import.source.soon')}</Badge>
        </p>
        <p className="text-body-small text-muted-foreground">{t(`admin.import.help.${source}`)}</p>
      </CardContent>
    </Card>
  );
}

/**
 * Options (66): update existing products, import as drafts, and where the stock goes.
 *
 * @param props - The options, the store's locations, their change, and read-only.
 * @returns The card.
 */
function OptionsCard({
  options,
  locations,
  readOnly,
  onChange,
}: {
  readonly options: ImportOptionsForm;
  readonly locations: readonly { readonly id: string; readonly name: string }[];
  readonly readOnly: boolean;
  readonly onChange: (options: ImportOptionsForm) => void;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  return (
    <Card>
      <CardHeader title={t('admin.import.options.title')} />
      <CardContent className="flex flex-col gap-4">
        <SwitchRow
          label={t('admin.import.options.updateExisting')}
          helper={t('admin.import.options.updateExistingHelp')}
          checked={options.updateExisting}
          readOnly={readOnly}
          onChange={(updateExisting) => {
            onChange({ ...options, updateExisting });
          }}
        />
        <SwitchRow
          label={t('admin.import.options.asDraft')}
          helper={t('admin.import.options.asDraftHelp')}
          checked={options.asDraft}
          readOnly={readOnly}
          onChange={(asDraft) => {
            onChange({ ...options, asDraft });
          }}
        />
        <div className="flex flex-col gap-2">
          <span className="text-label-default">{t('admin.import.options.stock')}</span>
          <FilterSelect
            className="w-full"
            label={t('admin.import.options.stock')}
            value={options.location}
            options={[
              [SKIP_VALUE, t('admin.import.options.noStock')],
              ...locations.map((location): [string, string] => [location.id, location.name]),
            ]}
            onChange={(location) => {
              if (!readOnly) onChange({ ...options, location });
            }}
          />
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * The summary (66): rows or products, variants, images and warnings, and the step's action.
 *
 * @param props - The import, the step, the action and whether it is running.
 * @returns The card.
 */
function SummaryCard({
  record,
  action,
}: {
  readonly record: ProductImportRecord;
  readonly action: React.ReactNode;
}): React.JSX.Element {
  const { t, locale } = useI18n<ProductCatalog>();
  const counts = record.counts;
  const rows: [string, number][] = counts
    ? [
        [t('admin.import.summary.products'), counts.products],
        [t('admin.import.summary.variants'), counts.variants],
        [t('admin.import.summary.images'), counts.images],
      ]
    : [[t('admin.import.summary.rows'), record.rowCount ?? 0]];
  return (
    <Card>
      <CardHeader title={t('admin.import.summary.title')} />
      <CardContent className="flex flex-col gap-3">
        <dl className="flex flex-col gap-2">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-center justify-between text-body-default">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="tabular-nums">{formatNumber(locale, value)}</dd>
            </div>
          ))}
          {counts && (
            <div className="flex items-center justify-between text-body-default">
              <dt className="text-muted-foreground">{t('admin.import.summary.warnings')}</dt>
              <dd>
                <Badge variant={record.issueCount > 0 ? 'warning' : 'secondary'}>
                  {formatNumber(locale, record.issueCount)}
                </Badge>
              </dd>
            </div>
          )}
        </dl>
        {action && <div className="flex flex-col gap-2 border-t border-border pt-3">{action}</div>}
      </CardContent>
    </Card>
  );
}

/**
 * The import screen of the current store.
 *
 * @returns The screen.
 */
function ProductImportScreen(): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const importId = readImportSearch(useSearch({ strict: false })).id ?? null;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { canEdit } = useCatalogStoreAccess(storeId);
  const [source, setSource] = useState<SourceChoice>('csv');
  const [mapping, setMapping] = useState<(ImportField | null)[]>([]);
  const [suggested, setSuggested] = useState<(ImportField | null)[]>([]);
  const [options, setOptions] = useState<ImportOptionsForm>({
    updateExisting: true,
    asDraft: true,
    location: SKIP_VALUE,
  });
  const [editing, setEditing] = useState(false);
  const recordKey = buildProductQueryKey(storeId, 'import', importId);
  const record = useQuery({
    queryKey: recordKey,
    queryFn: () => fetchImportRecord(storeId, importId ?? ''),
    enabled: importId !== null,
  });
  const jobId = record.data?.jobId ?? null;
  const job = useQuery({
    queryKey: buildProductQueryKey(storeId, 'import-job', jobId),
    queryFn: () => fetchImportJob(storeId, jobId ?? ''),
    enabled: jobId !== null,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'succeeded' || status === 'failed' || status === 'cancelled'
        ? false
        : JOB_REFRESH_MS;
    },
  });
  const locations = useQuery({
    queryKey: buildInventoryQueryKey(storeId, 'stock-locations'),
    queryFn: () => fetchStockLocationList(storeId),
  });

  // Once the job ends, read the import again (its status and the problems found while running).
  const jobStatus = job.data?.status ?? null;
  useEffect(() => {
    if (jobStatus === 'succeeded' || jobStatus === 'failed' || jobStatus === 'cancelled') {
      void queryClient.invalidateQueries({ queryKey: recordKey });
    }
  }, [jobStatus]);

  // A scanned import starts the mapping from its suggestion; a checked one from its choices.
  const loaded = record.data;
  useEffect(() => {
    if (!loaded) return;
    const fields = loaded.columns.map((column) => column.field ?? null);
    setMapping(fields);
    if (loaded.status === 'analyzed') setSuggested(fields);
    if (loaded.source && loaded.source !== 'generic') setSource(loaded.source);
    if (loaded.options) {
      setOptions({
        updateExisting: loaded.options.updateExisting,
        asDraft: loaded.options.asDraft,
        location: loaded.options.locationId ?? SKIP_VALUE,
      });
    }
  }, [loaded?.id, loaded?.status]);

  // Stock goes to the store's first location unless the person chose otherwise.
  const firstLocation = locations.data?.[0]?.location.locationId;
  useEffect(() => {
    if (firstLocation && !loaded?.options) {
      setOptions((current) =>
        current.location === SKIP_VALUE ? { ...current, location: firstLocation } : current,
      );
    }
  }, [firstLocation, loaded?.options]);

  /**
   * Shows another import (or none) in the address.
   *
   * @param id - The import, or `null` to start over.
   */
  function openImport(id: string | null): void {
    setEditing(false);
    void navigate({
      to: '/s/$storeId/products/import',
      params: { storeId },
      search: id ? { id } : {},
    });
  }

  const check = useMutation({
    mutationFn: () =>
      submitImportChoices(storeId, importId ?? '', {
        mapping,
        options: {
          updateExisting: options.updateExisting,
          asDraft: options.asDraft,
          locationId: options.location === SKIP_VALUE ? null : options.location,
        },
      }),
    onSuccess: (updated) => {
      setEditing(false);
      queryClient.setQueryData(recordKey, updated);
    },
  });
  const start = useMutation({
    mutationFn: () => startImportJob(storeId, importId ?? ''),
    onSuccess: (updated) => {
      queryClient.setQueryData(recordKey, updated);
    },
  });
  const cancel = useMutation({
    mutationFn: () => cancelImportJob(storeId, jobId ?? ''),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: buildProductQueryKey(storeId, 'import-job', jobId),
      }),
  });

  const startFailed = start.data?.status === 'previewed';
  const step: ImportStep = editing
    ? 'map'
    : readImportStep(importId ? (loaded?.status ?? null) : null, jobStatus);
  const locationOptions = (locations.data ?? []).map((card) => ({
    id: card.location.locationId,
    name: card.location.name,
  }));

  let main: React.ReactNode;
  let side: React.ReactNode;
  if (importId && !loaded) {
    main = record.error ? (
      <Alert variant="destructive" title={t('admin.import.error.load')} />
    ) : (
      <Skeleton className="h-64 w-full" />
    );
  } else if (step === 'upload' || !loaded) {
    main = (
      <UploadCard
        storeId={storeId}
        onScanned={(scanned) => {
          openImport(scanned.id);
        }}
      />
    );
    side = (
      <>
        <SourceCard source={source} onChange={setSource} />
        <OptionsCard
          options={options}
          locations={locationOptions}
          readOnly={!canEdit}
          onChange={setOptions}
        />
      </>
    );
  } else {
    const replace =
      step === 'map' || step === 'review'
        ? () => {
            openImport(null);
          }
        : null;
    main = (
      <>
        <FileCard record={loaded} onReplace={replace} />
        {step === 'map' && (
          <MappingCard
            record={loaded}
            mapping={mapping}
            suggested={suggested}
            onChange={setMapping}
          />
        )}
        {step === 'review' && <ReviewCard record={loaded} />}
        {step === 'importing' && (
          <ProgressCard
            job={job.data}
            canCancel={canEdit}
            cancelling={cancel.isPending || cancel.isSuccess}
            onCancel={() => {
              cancel.mutate();
            }}
          />
        )}
        {step === 'done' && (
          <ResultCard
            storeId={storeId}
            record={loaded}
            job={job.data}
            onAnother={() => {
              openImport(null);
            }}
          />
        )}
      </>
    );
    const action =
      step === 'map' ? (
        <>
          {check.error && (
            <Alert
              variant="destructive"
              title={describeImportError(t, check.error, t('admin.import.error.check'))}
            />
          )}
          <Button
            type="button"
            icon="arrowR"
            disabled={!canEdit || check.isPending || mapping.every((field) => field === null)}
            onClick={() => {
              check.mutate();
            }}
          >
            {t('admin.import.summary.continue')}
          </Button>
        </>
      ) : step === 'review' ? (
        <>
          {(start.error ?? startFailed) && (
            <Alert variant="destructive" title={t('admin.import.error.start')} />
          )}
          <Button
            type="button"
            icon="arrowR"
            disabled={!canEdit || start.isPending || (loaded.counts?.products ?? 0) === 0}
            onClick={() => {
              start.mutate();
            }}
          >
            {t('admin.import.summary.import', { count: loaded.counts?.products ?? 0 })}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setEditing(true);
            }}
          >
            {t('admin.import.summary.back')}
          </Button>
        </>
      ) : null;
    side = (
      <>
        {step === 'map' && <SourceCard source={source} onChange={setSource} />}
        {(step === 'map' || step === 'review') && (
          <OptionsCard
            options={options}
            locations={locationOptions}
            readOnly={!canEdit || step === 'review'}
            onChange={setOptions}
          />
        )}
        <SummaryCard record={loaded} action={action} />
      </>
    );
  }

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link
          to="/s/$storeId/products"
          params={{ storeId }}
          className="inline-flex items-center gap-1 self-start text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} />
          {t('admin.import.back')}
        </Link>
        <h1 className="text-heading-h3">{t('admin.import.title')}</h1>
        <p className="text-body-default text-muted-foreground">{t('admin.import.description')}</p>
      </header>
      <ImportSteps step={step} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">{main}</div>
        {side && <div className="flex flex-col gap-6">{side}</div>}
      </div>
    </section>
  );
}

/**
 * The import screen (66) with the products section's messages.
 *
 * @returns The page.
 */
export function ProductImportPage(): React.JSX.Element {
  return (
    <ProductMessages>
      <ProductImportScreen />
    </ProductMessages>
  );
}
