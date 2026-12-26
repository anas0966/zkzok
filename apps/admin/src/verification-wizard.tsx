/**
 * The business verification wizard (Figma 151–155, P5-03b), full screen: the business (151),
 * the owners and their identity (152, in `verification-owners.tsx`), the documents (153), the
 * bank account with its letter (154), and the review with the submission (155). Each step
 * saves as it goes, so "Save & exit" only leaves. A sent verification cannot be changed, so
 * the wizard then sends back to the verification page.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { MARKET_COUNTRY_CODES } from '@zkzok/core/stores/catalog';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { formatList, formatRegionName } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  FormField,
  Icon,
  Input,
  Radio,
  RadioGroup,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { buildProductQueryKey } from './catalog-shared.tsx';
import { FilterSelect } from './filter-select.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadSalesCatalog, loadVerificationCatalog, type VerificationCatalog } from './messages.ts';
import { BankDetailsDialog } from './payments-page.tsx';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { buildSalesSettingsQueryKey, requestPaymentSettings } from './sales-settings-api.ts';
import { readRouteParam, readStoreIdParam } from './store-route.ts';
import {
  buildVerificationQueryKey,
  listVerificationStepStates,
  requestStoreVerification,
  requestVerificationSubmission,
  submitVerificationBusiness,
  VERIFICATION_STEPS,
  type StoreVerificationRecord,
  type VerificationBusinessInput,
  type VerificationDocumentKind,
  type VerificationStep,
} from './verification-api.ts';
import { findVerificationDocument, VerificationDocumentRow } from './verification-documents.tsx';
import { VerificationOwnersStep } from './verification-owners.tsx';
import { WizardHeader } from './wizard-chrome.tsx';

/** What a step of the wizard gets: the store and its verification. */
interface WizardStepProps {
  readonly storeId: string;
  readonly record: StoreVerificationRecord;
}

/** The kinds of business (151). */
const BUSINESS_TYPES = ['company', 'soleProprietor', 'partnership'] as const;

/** The expected monthly sales (151). */
const MONTHLY_SALES_BANDS = ['under5k', 'from5kTo25k', 'from25kTo100k', 'over100k'] as const;

/** The business form, as typed (151). */
type BusinessForm = Record<keyof VerificationBusinessInput, string>;

/** The fields every business fills (the tax number is optional). */
const REQUIRED_BUSINESS_FIELDS = [
  'legalName',
  'registrationNumber',
  'incorporatedOn',
  'registeredAddress',
  'industry',
] as const satisfies readonly (keyof BusinessForm)[];

/**
 * Lists the documents a business uploads in step 3: the articles of association only for a
 * company, and the VAT certificate as an option. The bank letter belongs to step 4.
 *
 * @param businessType - The business's kind, or `null` before step 1.
 * @returns Each document's kind and whether it is optional.
 */
export function listStepDocuments(
  businessType: string | null,
): { readonly kind: VerificationDocumentKind; readonly optional: boolean }[] {
  return [
    { kind: 'commercialRegistration', optional: false },
    { kind: 'addressProof', optional: false },
    ...(businessType === 'company' || businessType === null
      ? [{ kind: 'articles' as const, optional: false }]
      : []),
    { kind: 'vatCertificate', optional: true },
  ];
}

/**
 * Turns the business form into step 1's input, or names the first empty field.
 *
 * @param form - The form.
 * @returns The input, or the empty field.
 */
export function convertBusinessForm(
  form: BusinessForm,
): VerificationBusinessInput | { readonly missing: keyof BusinessForm } {
  const missing = REQUIRED_BUSINESS_FIELDS.find((field) => !form[field].trim());
  if (missing) return { missing };
  return {
    businessType: form.businessType as VerificationBusinessInput['businessType'],
    country: form.country,
    legalName: form.legalName.trim(),
    registrationNumber: form.registrationNumber.trim(),
    taxNumber: form.taxNumber.trim() || null,
    industry: form.industry.trim(),
    monthlySales: form.monthlySales as VerificationBusinessInput['monthlySales'],
    registeredAddress: form.registeredAddress.trim(),
    incorporatedOn: form.incorporatedOn,
  };
}

/**
 * The wizard, with its messages.
 *
 * @returns The wizard.
 */
export function VerificationWizardPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadVerificationCatalog}>
      <VerificationWizard />
    </I18nScope>
  );
}

/**
 * The wizard around the current step: the header, the steps on the side, the step.
 *
 * @returns The wizard.
 */
function VerificationWizard(): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  const params = useParams({ strict: false }) as unknown;
  const storeId = readStoreIdParam(params);
  const step = readRouteParam(params, 'step') as VerificationStep;
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const verification = useQuery({
    queryKey: buildVerificationQueryKey(storeId, 'verification'),
    queryFn: () => requestStoreVerification(storeId),
  });
  const known = VERIFICATION_STEPS.includes(step);
  const number = VERIFICATION_STEPS.indexOf(step) + 1;
  const exit = (
    <Button variant="ghost" asChild>
      <Link to="/s/$storeId/settings/verification" params={{ storeId }}>
        {t('verification.wizard.saveExit')}
      </Link>
    </Button>
  );
  const record = verification.data;
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );
  const editable = record?.status === 'draft' || record?.status === 'actionNeeded';
  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <WizardHeader
        step={number}
        total={VERIFICATION_STEPS.length}
        label={t('verification.wizard.steps')}
        stepText={t('verification.wizard.progress', {
          step: number,
          total: VERIFICATION_STEPS.length,
        })}
        exit={exit}
      />
      <main className="flex flex-1 justify-center px-4 py-10">
        {!known || !record || !store.data ? (
          <div className="w-full max-w-3xl">
            <EditorLoadState
              missing={!known}
              failed={Boolean(verification.error) || store.data === null}
              errorTitle={t('verification.error.load')}
            />
          </div>
        ) : !canEdit || !editable ? (
          <Alert variant="info" title={t('verification.wizard.locked')} className="h-fit max-w-xl">
            <Link to="/s/$storeId/settings/verification" params={{ storeId }} className="underline">
              {t('verification.wizard.lockedBack')}
            </Link>
          </Alert>
        ) : (
          <div className="grid w-full max-w-5xl gap-8 md:grid-cols-[14rem_1fr]">
            <WizardSteps storeId={storeId} step={step} record={record} />
            <div className="flex max-w-xl flex-col gap-6">
              {step === 'business' && <BusinessStep storeId={storeId} record={record} />}
              {step === 'owners' && (
                <>
                  <VerificationOwnersStep
                    storeId={storeId}
                    storeName={store.data.name}
                    record={record}
                  />
                  <StepNavigation storeId={storeId} back="business" next="documents" />
                </>
              )}
              {step === 'documents' && <DocumentsStep storeId={storeId} record={record} />}
              {step === 'bank' && <BankStep storeId={storeId} record={record} />}
              {step === 'review' && <ReviewStep storeId={storeId} record={record} />}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

/**
 * The steps on the side: done, current, or next, each a link.
 *
 * @param props - The store, the current step and the verification.
 * @param props.storeId - The store.
 * @param props.step - The current step.
 * @param props.record - The verification.
 * @returns The list.
 */
function WizardSteps({
  storeId,
  step,
  record,
}: {
  readonly storeId: string;
  readonly step: VerificationStep;
  readonly record: StoreVerificationRecord;
}): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  return (
    <nav aria-label={t('verification.wizard.steps')}>
      <ol className="flex flex-col gap-1">
        {listVerificationStepStates(record.missing, false).map((state, index) => (
          <li key={state.step}>
            <Link
              to="/s/$storeId/verification/$step"
              params={{ storeId, step: state.step }}
              aria-current={state.step === step ? 'step' : undefined}
              className={
                state.step === step
                  ? 'flex items-start gap-3 rounded-md bg-muted p-2'
                  : 'flex items-start gap-3 rounded-md p-2'
              }
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border text-body-small">
                {state.done && state.step !== step ? <Icon name="check" size={14} /> : index + 1}
              </span>
              <span className="flex flex-col">
                <span className="text-body-semibold">{t(`verification.step.${state.step}`)}</span>
                <span className="text-body-small text-muted-foreground">
                  {t(`verification.step.${state.step}.description`)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * "Back" and the way on of a step that saves as it goes.
 *
 * @param props - The store and the steps before and after.
 * @param props.storeId - The store.
 * @param props.back - The step before.
 * @param props.next - The step after.
 * @returns The buttons.
 */
function StepNavigation({
  storeId,
  back,
  next,
}: {
  readonly storeId: string;
  readonly back: VerificationStep;
  readonly next: VerificationStep;
}): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  return (
    <div className="flex items-center justify-between gap-3">
      <Button variant="outline" icon="arrowL" asChild>
        <Link to="/s/$storeId/verification/$step" params={{ storeId, step: back }}>
          {t('verification.wizard.back')}
        </Link>
      </Button>
      <Button asChild>
        <Link to="/s/$storeId/verification/$step" params={{ storeId, step: next }}>
          {t('verification.wizard.continue')}
        </Link>
      </Button>
    </div>
  );
}

/**
 * Step 1, the business as registered (151): saved, then on to the owners.
 *
 * @param props - The store and its verification.
 * @param props.storeId - The store.
 * @param props.record - The verification.
 * @returns The step.
 */
function BusinessStep({ storeId, record }: WizardStepProps): React.JSX.Element {
  const { t, locale } = useI18n<VerificationCatalog>();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [form, setForm] = useState<BusinessForm>({
    businessType: record.businessType ?? 'company',
    country: record.country ?? 'JO',
    legalName: record.legalName ?? '',
    registrationNumber: record.registrationNumber ?? '',
    taxNumber: record.taxNumber ?? '',
    industry: record.industry ?? '',
    monthlySales: record.monthlySales ?? 'under5k',
    registeredAddress: record.registeredAddress ?? '',
    incorporatedOn: record.incorporatedOn ?? '',
  });
  const [problem, setProblem] = useState<keyof BusinessForm | null>(null);
  const save = useMutation({
    mutationFn: (input: VerificationBusinessInput) => submitVerificationBusiness(storeId, input),
    onSuccess: async (saved) => {
      queryClient.setQueryData(buildVerificationQueryKey(storeId, 'verification'), saved);
      await navigate({ to: '/s/$storeId/verification/$step', params: { storeId, step: 'owners' } });
    },
    onError: (error) => {
      if (error instanceof GraphqlRequestError && error.code === 'VALIDATION' && error.field) {
        setProblem(error.field as keyof BusinessForm);
        return;
      }
      showToast({ variant: 'error', title: t('verification.wizard.error.save') });
    },
  });
  const readError = (field: keyof BusinessForm): string | undefined =>
    problem === field
      ? t(
          REQUIRED_BUSINESS_FIELDS.includes(field as (typeof REQUIRED_BUSINESS_FIELDS)[number]) &&
            !form[field].trim()
            ? 'validation.required'
            : 'verification.wizard.error.field',
        )
      : undefined;
  const update = (field: keyof BusinessForm, value: string) => {
    setForm({ ...form, [field]: value });
  };
  const renderTextField = (
    field: Exclude<keyof BusinessForm, 'businessType'>,
    options: { readonly helper?: string; readonly type?: string; readonly max?: string } = {},
  ) => (
    <FormField
      label={t(`verification.business.${field}`)}
      helper={options.helper}
      error={readError(field)}
    >
      <Input
        type={options.type ?? 'text'}
        max={options.max}
        value={form[field]}
        maxLength={200}
        dir="auto"
        onChange={(event) => {
          update(field, event.target.value);
        }}
      />
    </FormField>
  );
  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const input = convertBusinessForm(form);
        if ('missing' in input) {
          setProblem(input.missing);
          return;
        }
        setProblem(null);
        save.mutate(input);
      }}
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('verification.business.title')}</h1>
        <p className="text-body-default text-muted-foreground">
          {t('verification.business.description')}
        </p>
      </header>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-body-semibold">{t('verification.business.type')}</legend>
        <RadioGroup
          value={form.businessType}
          aria-label={t('verification.business.type')}
          className="grid gap-3 sm:grid-cols-3"
          onValueChange={(value) => {
            update('businessType', value);
          }}
        >
          {BUSINESS_TYPES.map((type) => (
            <div
              key={type}
              className="rounded-lg border border-border p-3 has-[[data-state=checked]]:border-foreground"
            >
              <Radio
                value={type}
                label={
                  <span className="flex flex-col">
                    <span className="text-body-semibold">
                      {t(`verification.business.type.${type}`)}
                    </span>
                    <span className="text-body-small text-muted-foreground">
                      {t(`verification.business.type.${type}.hint`)}
                    </span>
                  </span>
                }
              />
            </div>
          ))}
        </RadioGroup>
      </fieldset>
      {renderTextField('legalName')}
      <div className="grid gap-4 sm:grid-cols-2">
        <FilterSelect
          label={t('verification.business.country')}
          className="w-full"
          value={form.country}
          onChange={(value) => {
            update('country', value);
          }}
          options={MARKET_COUNTRY_CODES.map((code) => [code, formatRegionName(locale, code)])}
        />
        {renderTextField('registrationNumber', {
          helper: t('verification.business.registrationNumber.hint'),
        })}
        {renderTextField('taxNumber', { helper: t('verification.business.taxNumber.hint') })}
        {renderTextField('incorporatedOn', {
          type: 'date',
          max: new Date().toISOString().slice(0, 10),
        })}
      </div>
      {renderTextField('registeredAddress')}
      <div className="grid gap-4 sm:grid-cols-2">
        {renderTextField('industry')}
        <FilterSelect
          label={t('verification.business.monthlySales')}
          className="w-full"
          value={form.monthlySales}
          onChange={(value) => {
            update('monthlySales', value);
          }}
          options={MONTHLY_SALES_BANDS.map((band) => [
            band,
            t(`verification.business.monthlySales.${band}`),
          ])}
        />
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={save.isPending}>
          {t('verification.wizard.continue')}
        </Button>
      </div>
    </form>
  );
}

/**
 * Step 3, the business's documents (153), each uploaded on its own.
 *
 * @param props - The store and its verification.
 * @param props.storeId - The store.
 * @param props.record - The verification.
 * @returns The step.
 */
function DocumentsStep({ storeId, record }: WizardStepProps): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('verification.documents.title')}</h1>
        <p className="text-body-default text-muted-foreground">
          {t('verification.documents.description')}
        </p>
      </header>
      <div className="flex flex-col gap-3">
        {listStepDocuments(record.businessType).map(({ kind, optional }) => (
          <VerificationDocumentRow
            key={kind}
            storeId={storeId}
            kind={kind}
            document={findVerificationDocument(record.documents, kind)}
            canEdit
            optional={optional}
          />
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Alert variant="success" icon="check" title={t('verification.documents.do')}>
          {t('verification.documents.do.body')}
        </Alert>
        <Alert variant="destructive" icon="x" title={t('verification.documents.dont')} role="note">
          {t('verification.documents.dont.body')}
        </Alert>
      </div>
      <StepNavigation storeId={storeId} back="owners" next="bank" />
    </>
  );
}

/**
 * Step 4, the bank account of the payment settings and its letter (154).
 *
 * @param props - The store and its verification.
 * @param props.storeId - The store.
 * @param props.record - The verification.
 * @returns The step.
 */
function BankStep({ storeId, record }: WizardStepProps): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const payments = useQuery({
    queryKey: buildSalesSettingsQueryKey(storeId, 'payments'),
    queryFn: () => requestPaymentSettings(storeId),
  });
  const bank = payments.data?.bankTransfer;
  const legalName = record.legalName ?? '';
  const mismatch =
    Boolean(bank?.accountHolder && legalName) &&
    bank?.accountHolder?.trim().toLowerCase() !== legalName.trim().toLowerCase();
  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('verification.bank.wizard.title')}</h1>
        <p className="text-body-default text-muted-foreground">
          {t('verification.bank.wizard.description', { legalName })}
        </p>
      </header>
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-5">
          <Icon name="building" size={18} />
          {record.hasBankAccount && bank?.bankName ? (
            <span className="flex flex-1 flex-col">
              <span className="text-body-semibold" dir="auto">
                {t('verification.bank.account', {
                  bank: bank.bankName,
                  iban: bank.ibanMasked ?? bank.cliqAlias ?? '',
                })}
              </span>
              <span className="text-body-small text-muted-foreground" dir="auto">
                {t('verification.bank.holder', { name: bank.accountHolder ?? '' })}
              </span>
            </span>
          ) : (
            <span className="flex-1 text-body-small text-muted-foreground">
              {t('verification.bank.none')}
            </span>
          )}
          <Button
            variant="outline"
            disabled={!payments.data}
            onClick={() => {
              setEditing(true);
            }}
          >
            {t(record.hasBankAccount ? 'verification.bank.edit' : 'verification.bank.add')}
          </Button>
        </CardContent>
      </Card>
      {mismatch && (
        <Alert variant="warning" title={t('verification.bank.holderMismatch', { legalName })} />
      )}
      <Card>
        <CardHeader title={t('verification.bank.letter')} />
        <CardContent>
          <VerificationDocumentRow
            storeId={storeId}
            kind="bankLetter"
            document={findVerificationDocument(record.documents, 'bankLetter')}
            canEdit
          />
        </CardContent>
      </Card>
      <Alert variant="info" title={t('verification.bank.direct.title')}>
        {t('verification.bank.direct.body')}
      </Alert>
      <StepNavigation storeId={storeId} back="documents" next="review" />
      {editing && payments.data && (
        <I18nScope loadCatalog={loadSalesCatalog}>
          <BankDetailsDialog
            storeId={storeId}
            settings={payments.data}
            enable={payments.data.bankTransfer.enabled}
            onClose={() => {
              setEditing(false);
              void queryClient.invalidateQueries({
                queryKey: buildVerificationQueryKey(storeId, 'verification'),
              });
            }}
          />
        </I18nScope>
      )}
    </>
  );
}

/**
 * Tells which step a missing item belongs to (`identity` to the owners, `documents.bankLetter`
 * to the bank).
 *
 * @param item - The missing item.
 * @returns The step.
 */
export function findMissingItemStep(item: string): VerificationStep {
  if (item === 'documents.bankLetter') return 'bank';
  if (item.startsWith('documents.')) return 'documents';
  if (item === 'identity') return 'owners';
  return VERIFICATION_STEPS.includes(item as VerificationStep)
    ? (item as VerificationStep)
    : 'review';
}

/**
 * Step 5, the summary and the submission (155): each section with its way back, what is
 * still missing, the two confirmations, and "Submit for review".
 *
 * @param props - The store and its verification.
 * @param props.storeId - The store.
 * @param props.record - The verification.
 * @returns The step.
 */
function ReviewStep({ storeId, record }: WizardStepProps): React.JSX.Element {
  const [confirmed, setConfirmed] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const { t, locale } = useI18n<VerificationCatalog>();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const missingSteps = [...new Set(record.missing.map(findMissingItemStep))];
  const submit = useMutation({
    mutationFn: () => requestVerificationSubmission(storeId),
    onSuccess: async (sent) => {
      queryClient.setQueryData(buildVerificationQueryKey(storeId, 'verification'), sent);
      showToast({ variant: 'success', title: t('verification.review.submitted') });
      await navigate({ to: '/s/$storeId/settings/verification', params: { storeId } });
    },
    onError: async () => {
      showToast({ variant: 'error', title: t('verification.wizard.error.save') });
      await queryClient.invalidateQueries({
        queryKey: buildVerificationQueryKey(storeId, 'verification'),
      });
    },
  });
  const renderSection = (step: VerificationStep, rows: readonly (readonly [string, string])[]) => (
    <Card>
      <CardHeader title={t(`verification.step.${step}`)}>
        <Button variant="ghost" icon="pencil" className="self-start" asChild>
          <Link
            to="/s/$storeId/verification/$step"
            params={{ storeId, step }}
            aria-label={t('verification.review.edit', { section: t(`verification.step.${step}`) })}
          >
            {t('verification.review.editShort')}
          </Link>
        </Button>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-body-small">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-end" dir="auto">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
  const legalName = record.legalName ?? '';
  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('verification.review.title')}</h1>
        <p className="text-body-default text-muted-foreground">
          {t('verification.review.description')}
        </p>
      </header>
      {missingSteps.length > 0 && (
        <Alert
          variant="warning"
          title={t('verification.review.missing', {
            steps: formatList(
              locale,
              missingSteps.map((step) => t(`verification.step.${step}`)),
            ),
          })}
        />
      )}
      {renderSection('business', [
        [t('verification.business.legalName'), legalName],
        [
          t('verification.business.type'),
          record.businessType && record.country
            ? t('verification.review.type', {
                type: t(`verification.business.type.${record.businessType}`),
                country: formatRegionName(locale, record.country),
              })
            : '',
        ],
        [t('verification.business.registrationNumber'), record.registrationNumber ?? ''],
        [t('verification.business.taxNumber'), record.taxNumber ?? ''],
      ])}
      {renderSection(
        'owners',
        record.owners.map((owner) => [
          owner.fullName,
          t('verification.review.owner', {
            role: t(`verification.owners.role.${owner.role}`),
            percent: owner.ownershipPercent,
            identity: t(`verification.owners.identity.${owner.identityStatus}`),
          }),
        ]),
      )}
      {renderSection(
        'documents',
        listStepDocuments(record.businessType)
          .filter(({ optional }) => !optional)
          .map(({ kind }) => [
            t(`verification.document.${kind}`),
            t(
              findVerificationDocument(record.documents, kind)
                ? 'verification.document.uploaded'
                : 'verification.review.missingDocument',
            ),
          ]),
      )}
      {renderSection('bank', [
        [
          t('verification.step.bank'),
          t(
            record.hasBankAccount
              ? 'verification.stat.bank.added'
              : 'verification.stat.bank.missing',
          ),
        ],
        [
          t('verification.document.bankLetter'),
          t(
            findVerificationDocument(record.documents, 'bankLetter')
              ? 'verification.document.uploaded'
              : 'verification.review.missingDocument',
          ),
        ],
      ])}
      <div className="flex flex-col gap-3">
        <Checkbox
          checked={confirmed}
          onCheckedChange={(checked) => {
            setConfirmed(checked === true);
          }}
          label={t('verification.review.confirm', { legalName })}
        />
        <Checkbox
          checked={agreed}
          onCheckedChange={(checked) => {
            setAgreed(checked === true);
          }}
          label={t('verification.review.terms')}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Button variant="outline" icon="arrowL" asChild>
          <Link to="/s/$storeId/verification/$step" params={{ storeId, step: 'bank' }}>
            {t('verification.wizard.back')}
          </Link>
        </Button>
        <Button
          disabled={!confirmed || !agreed || missingSteps.length > 0 || submit.isPending}
          onClick={() => {
            submit.mutate();
          }}
        >
          {t('verification.review.submit')}
        </Button>
      </div>
    </>
  );
}
