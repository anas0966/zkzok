/**
 * The business verification page (Figma 150, 156, 157 and 158, P5-03b), in the store's
 * settings: what the verification unlocks, where it stands, and what is left. A draft lists
 * the five steps (150); a sent one shows its progress (156); one that needs action lists what
 * to fix and takes a new copy of a rejected document (157); a verified one shows the bank
 * account and the payment apps (158); a rejected one, the reviewer's reason. The steps
 * themselves are the full-screen wizard (151–155).
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { formatDate } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Icon,
  type IconName,
  useToast,
} from '@zkzok/ui';
import { useRef, useState } from 'react';
import { buildProductQueryKey } from './catalog-shared.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadVerificationCatalog, type VerificationCatalog } from './messages.ts';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { buildSalesSettingsQueryKey, requestPaymentSettings } from './sales-settings-api.ts';
import { readStoreIdParam } from './store-route.ts';
import { StoreSettingsLayout } from './store-settings-nav.tsx';
import {
  buildVerificationQueryKey,
  requestStoreOrderUsage,
  requestStoreVerification,
  submitVerificationDocument,
  type StoreOrderUsageRecord,
  type StoreVerificationRecord,
  type VerificationDocumentKind,
  type VerificationDocumentRecord,
} from './verification-api.ts';

/** The wizard's steps, in order (151–155). */
export const VERIFICATION_STEPS = ['business', 'owners', 'documents', 'bank', 'review'] as const;

/** One of the wizard's steps. */
export type VerificationStep = (typeof VERIFICATION_STEPS)[number];

/** The monthly order limit before verification, as the platform sets it (P5-03). */
const MONTHLY_ORDER_LIMIT = 50;

/** The files a document may be. */
const DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/**
 * Tells which of the wizard's steps are done, from what a submission still lacks
 * (`missing`: `business`, `owners`, `identity`, `documents.<kind>`, `bank`). The review step is
 * done once nothing is missing and the verification was sent.
 *
 * @param missing - What is missing.
 * @param sent - Whether the verification was sent.
 * @returns Each step with whether it is done.
 */
export function listVerificationStepStates(
  missing: readonly string[],
  sent: boolean,
): { readonly step: VerificationStep; readonly done: boolean }[] {
  const isMissing = (prefix: string) => missing.some((item) => item.startsWith(prefix));
  return VERIFICATION_STEPS.map((step) => ({
    step,
    done:
      step === 'owners'
        ? !isMissing('owners') && !isMissing('identity')
        : step === 'review'
          ? sent && missing.length === 0
          : !isMissing(step),
  }));
}

/**
 * The verification page, with its messages.
 *
 * @returns The page.
 */
export function VerificationPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadVerificationCatalog}>
      <VerificationScreen />
    </I18nScope>
  );
}

/**
 * The verification page by the verification's state.
 *
 * @returns The page.
 */
function VerificationScreen(): React.JSX.Element {
  const { t, locale } = useI18n<VerificationCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const verification = useQuery({
    queryKey: buildVerificationQueryKey(storeId, 'verification'),
    queryFn: () => requestStoreVerification(storeId),
  });
  // The month's orders need orders: view; without it the card is left out.
  const seesOrders = hasAccess(
    store.data?.permissions.find((row) => row.area === 'orders'),
    'view',
  );
  const usage = useQuery({
    queryKey: buildVerificationQueryKey(storeId, 'usage'),
    queryFn: () => requestStoreOrderUsage(storeId),
    enabled: seesOrders,
  });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );

  if (!verification.data || !store.data) {
    return (
      <StoreSettingsLayout storeId={storeId}>
        <EditorLoadState
          missing={false}
          failed={Boolean(verification.error) || store.data === null}
          errorTitle={t('verification.error.load')}
          cards={2}
        />
      </StoreSettingsLayout>
    );
  }
  const record = verification.data;
  const formatDay = (value: string | null) =>
    value ? formatDate(locale, new Date(value), { dateStyle: 'medium' }) : '';

  return (
    <StoreSettingsLayout storeId={storeId}>
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('verification.title')}</h1>
        <p className="text-body-default text-muted-foreground">{t('verification.description')}</p>
      </header>
      <VerificationAlert record={record} storeName={store.data.name} formatDay={formatDay} />
      <VerificationStats record={record} usage={usage.data ?? null} formatDay={formatDay} />
      {record.status === 'draft' && <VerificationStepsCard record={record} />}
      {(record.status === 'submitted' || record.status === 'inReview') && (
        <VerificationProgressCard record={record} formatDay={formatDay} />
      )}
      {record.status === 'actionNeeded' && (
        <VerificationFixCard storeId={storeId} record={record} canEdit={canEdit} />
      )}
      {record.status === 'verified' && <VerifiedCards storeId={storeId} />}
      <p className="flex items-center gap-2 text-body-small text-muted-foreground">
        <Icon name="lock" size={14} />
        {t('verification.privacy')}
      </p>
    </StoreSettingsLayout>
  );
}

/**
 * The page's message by state: required (150), in review (156), action needed (157),
 * verified (158) or rejected with the reviewer's note.
 *
 * @param props - The verification, the store's name and the date format.
 * @param props.record - The verification.
 * @param props.storeName - The store's name.
 * @param props.formatDay - Formats a date.
 * @returns The alert.
 */
function VerificationAlert({
  record,
  storeName,
  formatDay,
}: {
  readonly record: StoreVerificationRecord;
  readonly storeName: string;
  readonly formatDay: (value: string | null) => string;
}): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  switch (record.status) {
    case 'draft':
      return (
        <Alert variant="warning" title={t('verification.alert.draft.title')}>
          {t('verification.alert.draft.body', { limit: MONTHLY_ORDER_LIMIT, store: storeName })}
        </Alert>
      );
    case 'submitted':
    case 'inReview':
      return (
        <Alert variant="info" icon="clock" title={t('verification.alert.review.title')}>
          {t('verification.alert.review.body', { date: formatDay(record.submittedAt) })}
        </Alert>
      );
    case 'actionNeeded':
      return (
        <Alert variant="destructive" title={t('verification.alert.action.title')}>
          {t('verification.alert.action.body')}
        </Alert>
      );
    case 'verified':
      return (
        <Alert variant="success" title={t('verification.alert.verified.title')}>
          {t('verification.alert.verified.body', {
            legalName: record.legalName ?? storeName,
            date: formatDay(record.verifiedAt),
          })}
        </Alert>
      );
    case 'rejected':
      return (
        <Alert variant="destructive" title={t('verification.alert.rejected.title')}>
          {t('verification.alert.rejected.body', { note: record.reviewNote ?? '' })}
        </Alert>
      );
  }
}

/**
 * One figure of the page's row: a label, a value and a note.
 *
 * @param props - The figure.
 * @param props.label - What it is.
 * @param props.value - Its value.
 * @param props.note - Its note.
 * @returns The card.
 */
function VerificationStat({
  label,
  value,
  note,
}: {
  readonly label: string;
  readonly value: string;
  readonly note: string;
}): React.JSX.Element {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 pt-4">
        <span className="text-body-small text-muted-foreground">{label}</span>
        <span className="text-heading-h4" dir="auto">
          {value}
        </span>
        <span className="text-body-small text-muted-foreground">{note}</span>
      </CardContent>
    </Card>
  );
}

/**
 * The row of figures: the month's orders against the limit, the payment apps, and the bank
 * account, the review time or the verification date by state.
 *
 * @param props - The verification, the order usage and the date format.
 * @param props.record - The verification.
 * @param props.usage - The month's orders, or `null` without orders: view.
 * @param props.formatDay - Formats a date.
 * @returns The row, or nothing when the state shows none (157, rejected).
 */
function VerificationStats({
  record,
  usage,
  formatDay,
}: {
  readonly record: StoreVerificationRecord;
  readonly usage: StoreOrderUsageRecord | null;
  readonly formatDay: (value: string | null) => string;
}): React.JSX.Element | null {
  const { t } = useI18n<VerificationCatalog>();
  if (record.status === 'actionNeeded' || record.status === 'rejected') return null;
  if (record.status === 'verified') {
    return (
      <div className="grid gap-4 md:grid-cols-3">
        <VerificationStat
          label={t('verification.stat.limit')}
          value={t('verification.stat.limit.none')}
          note={t('verification.stat.limit.was', { limit: MONTHLY_ORDER_LIMIT })}
        />
        <VerificationStat
          label={t('verification.stat.apps')}
          value={t('verification.stat.apps.unlocked')}
          note={t('verification.stat.apps.unlockedNote')}
        />
        <VerificationStat
          label={t('verification.stat.verifiedOn')}
          value={formatDay(record.verifiedAt)}
          note={t('verification.stat.verifiedOn.note')}
        />
      </div>
    );
  }
  const draft = record.status === 'draft';
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {usage && (
        <VerificationStat
          label={t('verification.stat.orders')}
          value={t('verification.stat.orders.value', {
            count: usage.ordersThisMonth,
            limit: usage.limit ?? MONTHLY_ORDER_LIMIT,
          })}
          note={
            usage.limit === null
              ? t('verification.stat.orders.grace')
              : t(draft ? 'verification.stat.orders.limit' : 'verification.stat.orders.lifts')
          }
        />
      )}
      <VerificationStat
        label={t('verification.stat.apps')}
        value={t('verification.stat.apps.locked')}
        note={t('verification.stat.apps.lockedNote')}
      />
      {draft ? (
        <VerificationStat
          label={t('verification.stat.bank')}
          value={t(
            record.hasBankAccount
              ? 'verification.stat.bank.added'
              : 'verification.stat.bank.missing',
          )}
          note={t('verification.stat.bank.note')}
        />
      ) : (
        <VerificationStat
          label={t('verification.stat.reviewTime')}
          value={t('verification.stat.reviewTime.value')}
          note={t('verification.stat.reviewTime.note')}
        />
      )}
    </div>
  );
}

/** Each step's icon in the list of 150. */
const STEP_ICONS: Readonly<Record<VerificationStep, IconName>> = {
  business: 'building',
  owners: 'users',
  documents: 'file',
  bank: 'card',
  review: 'check',
};

/**
 * The five steps and where each stands (150).
 *
 * @param props - The verification.
 * @param props.record - The verification.
 * @returns The card.
 */
function VerificationStepsCard({
  record,
}: {
  readonly record: StoreVerificationRecord;
}): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  return (
    <Card>
      <CardHeader
        title={t('verification.steps.title')}
        description={t('verification.steps.description')}
      >
        <Badge className="self-start" variant="warning">
          {t('verification.steps.required')}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ol className="flex flex-col gap-4">
          {listVerificationStepStates(record.missing, false).map(({ step, done }) => (
            <li key={step} className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
                <Icon name={STEP_ICONS[step]} size={16} />
              </span>
              <span className="flex flex-1 flex-col">
                <span className="text-body-semibold">{t(`verification.step.${step}`)}</span>
                <span className="text-body-small text-muted-foreground">
                  {t(`verification.step.${step}.description`)}
                </span>
              </span>
              <Badge variant={done ? 'success' : 'outline'}>
                {t(done ? 'verification.step.state.done' : 'verification.step.state.notStarted')}
              </Badge>
            </li>
          ))}
        </ol>
        <p className="text-body-small text-muted-foreground">{t('verification.steps.footer')}</p>
      </CardContent>
    </Card>
  );
}

/**
 * A sent verification's progress (156): sent, the manual review, and payment apps on.
 *
 * @param props - The verification and the date format.
 * @param props.record - The verification.
 * @param props.formatDay - Formats a date.
 * @returns The card.
 */
function VerificationProgressCard({
  record,
  formatDay,
}: {
  readonly record: StoreVerificationRecord;
  readonly formatDay: (value: string | null) => string;
}): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  const stages = [
    {
      key: 'submitted',
      title: t('verification.progress.submitted'),
      note: formatDay(record.submittedAt),
      state: 'done',
    },
    {
      key: 'review',
      title: t('verification.progress.review'),
      note: t('verification.progress.review.description'),
      state: 'current',
    },
    {
      key: 'apps',
      title: t('verification.progress.apps'),
      note: t('verification.progress.apps.description'),
      state: 'next',
    },
  ] as const;
  return (
    <Card>
      <CardHeader title={t('verification.progress.title')}>
        <Badge className="self-start" variant="warning">
          {t('verification.progress.badge')}
        </Badge>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-2">
          {stages.map((stage, index) => (
            <li
              key={stage.key}
              aria-current={stage.state === 'current' ? 'step' : undefined}
              className={
                stage.state === 'current'
                  ? 'flex items-center gap-3 rounded-md bg-muted p-2'
                  : 'flex items-center gap-3 p-2'
              }
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border text-body-small">
                {stage.state === 'done' ? <Icon name="check" size={14} /> : index + 1}
              </span>
              <span className="flex flex-col">
                <span className="text-body-semibold">{stage.title}</span>
                <span className="text-body-small text-muted-foreground">{stage.note}</span>
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

/**
 * What a verification that needs action has to fix (157): each rejected document with the
 * reviewer's reason and a new copy to upload, and each owner whose identity check failed.
 *
 * @param props - The store, its verification, and whether the member may change it.
 * @param props.storeId - The store.
 * @param props.record - The verification.
 * @param props.canEdit - Whether the member has settings: edit.
 * @returns The card.
 */
function VerificationFixCard({
  storeId,
  record,
  canEdit,
}: {
  readonly storeId: string;
  readonly record: StoreVerificationRecord;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  const rejected = record.documents.filter((document) => document.status === 'rejected');
  const failed = record.owners.filter((owner) => owner.identityStatus === 'failed');
  return (
    <Card>
      <CardHeader
        title={t('verification.fix.title')}
        description={t('verification.fix.count', { count: rejected.length + failed.length })}
      >
        <Badge className="self-start" variant="destructive">
          {t('verification.fix.badge')}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {rejected.map((document) => (
          <RejectedDocumentRow
            key={document.id}
            storeId={storeId}
            document={document}
            canEdit={canEdit}
          />
        ))}
        {failed.map((owner) => (
          <Alert key={owner.id} variant="destructive" icon="user" title={owner.fullName}>
            {t('verification.fix.identity', { name: owner.fullName })}
          </Alert>
        ))}
        <p className="text-body-small text-muted-foreground">{t('verification.fix.note')}</p>
      </CardContent>
    </Card>
  );
}

/**
 * A rejected document with the reviewer's reason and its replacement (157).
 *
 * @param props - The store, the document, and whether the member may replace it.
 * @param props.storeId - The store.
 * @param props.document - The rejected document.
 * @param props.canEdit - Whether the member has settings: edit.
 * @returns The row.
 */
function RejectedDocumentRow({
  storeId,
  document,
  canEdit,
}: {
  readonly storeId: string;
  readonly document: VerificationDocumentRecord;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t, locale } = useI18n<VerificationCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [share, setShare] = useState(0);
  const title = t(`verification.document.${document.kind}`);
  const upload = useMutation({
    mutationFn: (file: File) =>
      submitVerificationDocument(
        storeId,
        document.kind satisfies VerificationDocumentKind,
        file,
        setShare,
      ),
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('verification.fix.replaced') });
      await queryClient.invalidateQueries({
        queryKey: buildVerificationQueryKey(storeId, 'verification'),
      });
    },
    onError: (error) => {
      const invalid =
        error instanceof GraphqlRequestError &&
        (error.code === 'INVALID_FILE' || error.code === 'VALIDATION');
      showToast({
        variant: 'error',
        title: t(invalid ? 'verification.error.invalidFile' : 'verification.error.upload'),
      });
    },
  });
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3">
      <Icon name="file" size={18} className="shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-body-semibold">{title}</span>
        <span className="text-body-small text-destructive" dir="auto">
          {t('verification.fix.rejected', { reason: document.rejectionReason ?? '' })}
        </span>
        <span className="text-body-small text-muted-foreground">
          {upload.isPending
            ? t('verification.fix.replacing', {
                percent: new Intl.NumberFormat(locale, { style: 'percent' }).format(share),
              })
            : t('verification.fix.formats')}
        </span>
      </div>
      {canEdit && (
        <>
          <input
            ref={input}
            type="file"
            accept={DOCUMENT_ACCEPT}
            className="hidden"
            aria-label={`${t('verification.fix.replace')} ${title}`}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload.mutate(file);
              event.target.value = '';
            }}
          />
          <Button
            variant="outline"
            icon="upload"
            disabled={upload.isPending}
            onClick={() => input.current?.click()}
          >
            {t('verification.fix.replace')}
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * A verified store's bank account for transfers and the payment apps to install (158).
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The cards.
 */
function VerifiedCards({ storeId }: { readonly storeId: string }): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  const payments = useQuery({
    queryKey: buildSalesSettingsQueryKey(storeId, 'payments'),
    queryFn: () => requestPaymentSettings(storeId),
  });
  const bank = payments.data?.bankTransfer;
  return (
    <>
      {bank?.bankName && (
        <Card>
          <CardHeader title={t('verification.bank.title')}>
            <Button className="self-start" variant="outline" asChild>
              <Link to="/s/$storeId/settings/payments" params={{ storeId }}>
                {t('verification.bank.change')}
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="flex items-center gap-3">
            <Icon name="building" size={18} />
            <span className="flex-1 text-body-semibold" dir="auto">
              {t('verification.bank.account', {
                bank: bank.bankName,
                iban: bank.ibanMasked ?? bank.cliqAlias ?? '',
              })}
            </span>
            <Badge variant="success">{t('verification.bank.verified')}</Badge>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader title={t('verification.apps.title')}>
          <Button className="self-start" variant="ghost" icon="arrowR" asChild>
            <Link to="/s/$storeId/apps" params={{ storeId }}>
              {t('verification.apps.browse')}
            </Link>
          </Button>
        </CardHeader>
      </Card>
    </>
  );
}
