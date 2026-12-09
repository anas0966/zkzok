/**
 * The store setup wizard (Figma 03–06): a full-screen layout with the step indicator and
 * "Save & exit", then store details, markets, plan, and "store ready". Every step saves to
 * the API, so the wizard resumes where the person left it.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import {
  INDUSTRIES,
  MARKET_COUNTRY_CODES,
  SELLING_STAGES,
  STORE_CURRENCIES,
  STOREFRONT_LANGUAGES,
  calculateMonthlyPrice,
  suggestMarketDefaults,
  type BillingInterval,
  type Industry,
  type MarketCountry,
  type SellingStage,
  type StoreCurrency,
  type StorefrontLanguage,
  type StorePlanId,
} from '@zkzok/core/stores/catalog';
import {
  findSubdomainProblem,
  normalizeSubdomain,
  suggestSubdomain,
} from '@zkzok/core/stores/subdomain';
import { formatCurrency, formatDate, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  FormField,
  Icon,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type IconName,
} from '@zkzok/ui';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { GraphqlRequestError } from './graphql-client.ts';
import { useCurrentAccount } from './current-account.ts';
import type { AdminCatalog } from './messages.ts';
import {
  checkSubdomain,
  fetchSetupOptions,
  fetchSetupStore,
  saveStoreDetails,
  saveStoreMarkets,
  saveStorePlan,
  type SetupStore,
  type StoreDetails,
} from './setup-api.ts';
import { STORES_QUERY_KEY } from './session.ts';

/** Cache key of the wizard's options. */
const SETUP_OPTIONS_QUERY_KEY = ['setup-options'] as const;

/**
 * Cache key of one store.
 *
 * @param id - The store.
 * @returns The key.
 */
const createStoreQueryKey = (id: string) => ['store', id] as const;

/** Wait after typing before checking an address, in milliseconds. */
const SUBDOMAIN_CHECK_DELAY_MS = 400;

/** Icon of each industry card (Figma 03). */
const INDUSTRY_ICONS: Readonly<Record<Industry, IconName>> = {
  fashion: 'tag',
  electronics: 'monitor',
  home: 'home',
  beauty: 'sparkles',
  food: 'gift',
  other: 'more',
};

/** Saves the open step and leaves the wizard; `null` when the step has nothing to save. */
type SaveAndExit = (() => Promise<void>) | null;

/** Lets the open step tell the layout's "Save & exit" how to save it. */
const SaveAndExitContext = createContext<{ current: SaveAndExit }>({ current: null });

/**
 * Registers how "Save & exit" saves the open step (it submits the step, then leaves).
 *
 * @param save - Saves the step; throws when the form is not valid yet.
 * @returns Nothing.
 */
function useSaveAndExit(save: () => Promise<void>): void {
  const slot = useContext(SaveAndExitContext);
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    slot.current = () => latest.current();
    return () => {
      slot.current = null;
    };
  }, [slot]);
}

/**
 * Maps a failed setup request to the alert's message.
 *
 * @param error - What the request threw.
 * @returns The message key.
 */
function readSetupErrorKey(error: unknown): keyof AdminCatalog {
  if (!(error instanceof GraphqlRequestError)) return 'admin.setup.error.unknown';
  switch (error.code) {
    case 'SUBDOMAIN_TAKEN':
      return 'admin.setup.error.subdomainTaken';
    case 'VALIDATION':
      return 'admin.setup.error.validation';
    case 'NOT_FOUND':
      return 'admin.setup.error.notFound';
    case 'NETWORK':
      return 'admin.setup.error.network';
    default:
      return 'admin.setup.error.unknown';
  }
}

/**
 * Shows why the last save failed.
 *
 * @param props - What the save threw, if anything.
 * @returns The alert, or nothing.
 */
function SetupErrorAlert({ error }: { readonly error: unknown }): React.JSX.Element | null {
  const { t } = useI18n<AdminCatalog>();
  if (!error) return null;
  return <Alert variant="destructive" title={t(readSetupErrorKey(error))} role="alert" />;
}

/**
 * Wizard step of the current path: 1 details, 2 markets, 3 plan, 4 ready.
 *
 * @param pathname - The current path.
 * @returns The step number.
 */
function readSetupStepNumber(pathname: string): number {
  if (pathname.endsWith('/markets')) return 2;
  if (pathname.endsWith('/plan')) return 3;
  if (pathname.endsWith('/ready')) return 4;
  return 1;
}

/**
 * The wizard's full-screen layout (Figma 03–06): brand, step dots, "Save & exit".
 *
 * @returns The layout around the current step.
 */
export function SetupLayout(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const step = readSetupStepNumber(pathname);
  const [slot] = useState<{ current: SaveAndExit }>(() => ({ current: null }));
  const [leaving, setLeaving] = useState(false);
  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-3">
        <span className="flex items-center gap-2 text-heading-h5">
          <Icon name="store" size={20} />
          {t('admin.appName')}
        </span>
        <div
          className="flex items-center gap-3"
          aria-label={t('admin.setup.progress')}
          role="group"
        >
          <ol className="flex items-center gap-1.5" aria-hidden="true">
            {[1, 2, 3, 4].map((dot) => (
              <li
                key={dot}
                className={
                  dot === step
                    ? 'h-1.5 w-5 rounded-full bg-foreground'
                    : dot < step
                      ? 'size-1.5 rounded-full bg-foreground'
                      : 'size-1.5 rounded-full bg-border'
                }
              />
            ))}
          </ol>
          <span className="text-body-small text-muted-foreground">
            {t('admin.setup.step', { step })}
          </span>
        </div>
        {step < 4 ? (
          <Button
            variant="ghost"
            disabled={leaving}
            onClick={() => {
              setLeaving(true);
              const save = slot.current ?? (() => Promise.resolve());
              save()
                .then(() => navigate({ to: '/' }))
                .catch(() => undefined)
                .finally(() => {
                  setLeaving(false);
                });
            }}
          >
            {t('admin.setup.saveExit')}
          </Button>
        ) : (
          <span />
        )}
      </header>
      <main className="flex flex-1 justify-center px-4 py-10">
        <SaveAndExitContext.Provider value={slot}>
          <Outlet />
        </SaveAndExitContext.Provider>
      </main>
    </div>
  );
}

/**
 * Title and description of a wizard step.
 *
 * @param props - Title and description.
 * @returns The heading block.
 */
function StepHeading({
  title,
  description,
}: {
  readonly title: string;
  readonly description: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-heading-h2">{title}</h1>
      <p className="text-body-default text-muted-foreground">{description}</p>
    </div>
  );
}

/**
 * Names countries in the shown language (Intl, so no list to translate).
 *
 * @param locale - The admin language.
 * @returns A function from country code to name.
 */
function useCountryName(locale: SupportedLocale): (code: MarketCountry) => string {
  const [names] = useState(() => new Intl.DisplayNames([locale], { type: 'region' }));
  return (code) => names.of(code) ?? code;
}

/**
 * Reads the `$storeId` path parameter of the current wizard step.
 *
 * @returns The store id, or `undefined` on `/setup`.
 */
function useStoreIdParam(): string | undefined {
  const params: { storeId?: unknown } = useParams({ strict: false });
  return typeof params.storeId === 'string' ? params.storeId : undefined;
}

/**
 * Delays a value until it stops changing.
 *
 * @param value - The changing value.
 * @param delayMs - How long it must stay the same.
 * @returns The settled value.
 */
function useSettledValue<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);
  return settled;
}

/**
 * Loads a store of the wizard through the cache.
 *
 * @param storeId - The store, if any.
 * @returns The query.
 */
function useSetupStore(
  storeId: string | undefined,
): ReturnType<typeof useQuery<SetupStore | null>> {
  return useQuery({
    queryKey: createStoreQueryKey(storeId ?? 'new'),
    queryFn: () => (storeId ? fetchSetupStore(storeId) : Promise.resolve(null)),
  });
}

/**
 * Wraps a step while its store loads, and when it is not the person's.
 *
 * @param props - The query and the step.
 * @returns The step, a loading line, or "not found".
 */
function StoreGate({
  query,
  children,
}: {
  readonly query: ReturnType<typeof useSetupStore>;
  readonly children: (store: SetupStore) => ReactNode;
}): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  if (query.isPending) return <p className="text-muted-foreground">{t('common.loading')}</p>;
  if (!query.data) {
    return (
      <Alert variant="destructive" title={t('admin.setup.error.notFound')}>
        <Link to="/">{t('admin.nav.home')}</Link>
      </Alert>
    );
  }
  return <>{children(query.data)}</>;
}

/**
 * Screen 03 for a new store (`/setup`).
 *
 * @returns The step.
 */
export function NewStoreDetailsPage(): React.JSX.Element {
  return <StoreDetailsForm store={null} />;
}

/**
 * Screen 03 for an existing store (`/setup/$storeId/details`, from "Back").
 *
 * @returns The step.
 */
export function StoreDetailsPage(): React.JSX.Element {
  const storeId = useStoreIdParam();
  const query = useSetupStore(storeId);
  return <StoreGate query={query}>{(store) => <StoreDetailsForm store={store} />}</StoreGate>;
}

/**
 * The store details form (screen 03): name, address with a live check, industry, country
 * and selling stage. Creates the store, or saves it when it exists.
 *
 * @param props - The store when editing, `null` when creating.
 * @returns The form.
 * @see saveStoreDetails - the save.
 */
function StoreDetailsForm({ store }: { readonly store: SetupStore | null }): React.JSX.Element {
  const { account } = useCurrentAccount();
  const { t, locale } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const formatCountryName = useCountryName(locale);
  const options = useQuery({ queryKey: SETUP_OPTIONS_QUERY_KEY, queryFn: fetchSetupOptions });
  const [name, setName] = useState(store?.name ?? '');
  const [subdomain, setSubdomain] = useState(store?.subdomain ?? '');
  const [subdomainEdited, setSubdomainEdited] = useState(store !== null);
  const [industry, setIndustry] = useState<Industry | null>(store?.industry ?? null);
  const [country, setCountry] = useState<MarketCountry>(store?.country ?? 'JO');
  const [sellingStage, setSellingStage] = useState<SellingStage>(store?.sellingStage ?? 'starting');
  const [showProblems, setShowProblems] = useState(false);

  const normalized = normalizeSubdomain(subdomain);
  const localProblem = findSubdomainProblem(normalized);
  const settled = useSettledValue(normalized, SUBDOMAIN_CHECK_DELAY_MS);
  const availability = useQuery({
    queryKey: ['subdomain', settled],
    queryFn: () => checkSubdomain(settled),
    enabled: localProblem === null && settled === normalized && settled !== store?.subdomain,
    staleTime: 30_000,
  });
  const problem =
    localProblem ?? (normalized === store?.subdomain ? null : (availability.data?.problem ?? null));

  const save = useMutation({
    // A new store goes to the account being worked in, when the person owns it.
    mutationFn: (input: StoreDetails) =>
      saveStoreDetails(input, store?.id, account?.isOwner ? account.id : undefined),
    onSuccess: async (saved) => {
      queryClient.setQueryData(createStoreQueryKey(saved.id), saved);
      await queryClient.invalidateQueries({ queryKey: STORES_QUERY_KEY });
    },
  });

  /**
   * Validates locally and saves; throws when the form is not ready.
   *
   * @returns The saved store.
   */
  const submitDetails = async (): Promise<SetupStore> => {
    setShowProblems(true);
    if (!name.trim() || !industry || problem) throw new Error('form not ready');
    return save.mutateAsync({
      name: name.trim(),
      subdomain: normalized,
      industry,
      country,
      sellingStage,
    });
  };
  useSaveAndExit(async () => {
    await submitDetails();
  });

  const domain = options.data?.storefrontDomain ?? '';
  const subdomainHelper = (() => {
    if (!normalized) return undefined;
    if (problem) return undefined;
    if (availability.isFetching) return t('admin.setup.details.addressChecking');
    return t('admin.setup.details.addressFree');
  })();
  const takenOnSave =
    save.error instanceof GraphqlRequestError && save.error.code === 'SUBDOMAIN_TAKEN';
  // A rule is shown once the person typed or tried to continue, not on an empty new form.
  const visibleProblem = showProblems || normalized.length > 0 ? problem : null;
  const subdomainError = visibleProblem
    ? t(`admin.setup.subdomain.${visibleProblem}`)
    : takenOnSave
      ? t('admin.setup.subdomain.taken')
      : undefined;

  return (
    <form
      className="flex w-full max-w-xl flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        submitDetails()
          .then((saved) =>
            navigate({ to: '/setup/$storeId/markets', params: { storeId: saved.id } }),
          )
          .catch(() => undefined);
      }}
    >
      <StepHeading
        title={t('admin.setup.details.title')}
        description={t('admin.setup.details.description')}
      />
      <SetupErrorAlert error={save.error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label={t('admin.setup.details.name')}
          {...(showProblems && !name.trim() ? { error: t('validation.required') } : {})}
        >
          <Input
            value={name}
            required
            maxLength={80}
            autoComplete="organization"
            onChange={(event) => {
              setName(event.target.value);
              if (!subdomainEdited) setSubdomain(suggestSubdomain(event.target.value));
            }}
          />
        </FormField>
        <FormField
          label={t('admin.setup.details.address')}
          {...(subdomainError
            ? { error: subdomainError }
            : subdomainHelper
              ? { helper: subdomainHelper }
              : {})}
        >
          <div className="relative" dir="ltr">
            <Input
              value={subdomain}
              required
              spellCheck={false}
              autoCapitalize="none"
              className="pe-28"
              onChange={(event) => {
                setSubdomain(event.target.value);
                setSubdomainEdited(true);
              }}
            />
            <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-body-small text-muted-foreground">
              .{domain}
            </span>
          </div>
        </FormField>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-label-default">{t('admin.setup.details.industry')}</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {INDUSTRIES.map((option) => (
            <label
              key={option}
              className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-3 text-body-default has-[:checked]:border-2 has-[:checked]:border-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
            >
              <input
                type="radio"
                name="industry"
                value={option}
                className="sr-only"
                checked={industry === option}
                onChange={() => {
                  setIndustry(option);
                }}
              />
              <Icon name={INDUSTRY_ICONS[option]} size={16} />
              {t(`admin.setup.industry.${option}`)}
            </label>
          ))}
        </div>
        {showProblems && !industry && (
          <p className="text-body-small text-destructive">{t('validation.required')}</p>
        )}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t('admin.setup.details.country')}>
          <Select
            value={country}
            onValueChange={(value) => {
              setCountry(value as MarketCountry);
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MARKET_COUNTRY_CODES.map((code) => (
                <SelectItem key={code} value={code}>
                  {formatCountryName(code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label={t('admin.setup.details.sellingStage')}>
          <Select
            value={sellingStage}
            onValueChange={(value) => {
              setSellingStage(value as SellingStage);
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SELLING_STAGES.map((stage) => (
                <SelectItem key={stage} value={stage}>
                  {t(`admin.setup.sellingStage.${stage}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <Button type="submit" icon="arrowR" className="self-end" disabled={save.isPending}>
        {t('admin.setup.continue')}
      </Button>
    </form>
  );
}

/**
 * A toggle chip (currencies, markets) with its pressed state announced.
 *
 * @param props - Label, state and change handler.
 * @returns The chip.
 */
function ToggleChip({
  label,
  pressed,
  disabled = false,
  onToggle,
}: {
  readonly label: string;
  readonly pressed: boolean;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onToggle}
      className={
        pressed
          ? 'flex items-center gap-1 rounded-full bg-foreground px-3 py-1 text-body-small text-background disabled:opacity-60'
          : 'rounded-full border border-border px-3 py-1 text-body-small text-foreground hover:bg-accent'
      }
    >
      {pressed && <Icon name="check" size={12} />}
      {label}
    </button>
  );
}

/**
 * Screen 04 (`/setup/$storeId/markets`).
 *
 * @returns The step.
 */
export function StoreMarketsPage(): React.JSX.Element {
  const storeId = useStoreIdParam();
  const query = useSetupStore(storeId);
  return <StoreGate query={query}>{(store) => <StoreMarketsForm store={store} />}</StoreGate>;
}

/**
 * The markets form (screen 04): storefront languages with a default, currencies with a
 * default, the primary market and other markets. Starts from the country's suggestions.
 *
 * @param props - The store.
 * @returns The form.
 * @see suggestMarketDefaults - first guesses.
 */
function StoreMarketsForm({ store }: { readonly store: SetupStore }): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const formatCountryName = useCountryName(locale);
  const suggested = suggestMarketDefaults(store.country);
  const saved = store.languages.length > 0;
  const [languages, setLanguages] = useState<StorefrontLanguage[]>(
    saved ? [...store.languages] : ['ar', 'en'],
  );
  const [defaultLanguage, setDefaultLanguage] = useState<StorefrontLanguage>(
    store.defaultLanguage ?? locale,
  );
  const [currencies, setCurrencies] = useState<StoreCurrency[]>(
    saved ? [...store.currencies] : [...suggested.currencies],
  );
  const [defaultCurrency, setDefaultCurrency] = useState<StoreCurrency>(
    store.defaultCurrency ?? suggested.defaultCurrency,
  );
  const [primaryMarket, setPrimaryMarket] = useState<MarketCountry>(
    store.primaryMarket ?? suggested.primaryMarket,
  );
  const [otherMarkets, setOtherMarkets] = useState<MarketCountry[]>([...store.otherMarkets]);

  const save = useMutation({
    mutationFn: () =>
      saveStoreMarkets(store.id, {
        languages,
        defaultLanguage,
        currencies,
        defaultCurrency,
        primaryMarket,
        otherMarkets: otherMarkets.filter((code) => code !== primaryMarket),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(createStoreQueryKey(updated.id), updated);
    },
  });
  useSaveAndExit(async () => {
    await save.mutateAsync();
  });

  const toggleLanguage = (language: StorefrontLanguage): void => {
    const next = languages.includes(language)
      ? languages.filter((item) => item !== language)
      : [...languages, language];
    setLanguages(next);
    if (!next.includes(defaultLanguage) && next[0]) setDefaultLanguage(next[0]);
  };
  const toggleCurrency = (currency: StoreCurrency): void => {
    const next = currencies.includes(currency)
      ? currencies.filter((item) => item !== currency)
      : [...currencies, currency];
    setCurrencies(next);
    if (!next.includes(defaultCurrency) && next[0]) setDefaultCurrency(next[0]);
  };

  return (
    <form
      className="flex w-full max-w-xl flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        save
          .mutateAsync()
          .then(() => navigate({ to: '/setup/$storeId/plan', params: { storeId: store.id } }))
          .catch(() => undefined);
      }}
    >
      <StepHeading
        title={t('admin.setup.markets.title')}
        description={t('admin.setup.markets.description')}
      />
      <SetupErrorAlert error={save.error} />
      <Card>
        <CardContent className="flex flex-col gap-3 pt-6">
          <div className="flex flex-col gap-1">
            <h2 className="text-label-default">{t('admin.setup.markets.languages')}</h2>
            <p className="text-body-small text-muted-foreground">
              {t('admin.setup.markets.languagesHint')}
            </p>
          </div>
          {STOREFRONT_LANGUAGES.map((language) => {
            const chosen = languages.includes(language);
            return (
              <div
                key={language}
                className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5"
              >
                <div className="flex flex-col">
                  <Checkbox
                    label={t(`admin.setup.markets.language.${language}`)}
                    checked={chosen}
                    disabled={chosen && languages.length === 1}
                    onCheckedChange={() => {
                      toggleLanguage(language);
                    }}
                  />
                  <span className="ps-6 text-body-small text-muted-foreground">
                    {t(`admin.setup.markets.languageHint.${language}`)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {language === 'ar' && (
                    <Badge variant="outline">{t('admin.setup.markets.rtl')}</Badge>
                  )}
                  {defaultLanguage === language ? (
                    <Badge variant="secondary">{t('admin.setup.markets.default')}</Badge>
                  ) : (
                    chosen && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-auto px-2 py-1 text-body-small"
                        onClick={() => {
                          setDefaultLanguage(language);
                        }}
                      >
                        {t('admin.setup.markets.makeDefault')}
                      </Button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <div className="flex flex-col gap-1">
            <h2 className="text-label-default">{t('admin.setup.markets.currencies')}</h2>
            <p className="text-body-small text-muted-foreground">
              {t('admin.setup.markets.currenciesHint')}
            </p>
          </div>
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={t('admin.setup.markets.currencies')}
          >
            {STORE_CURRENCIES.map((currency) => (
              <ToggleChip
                key={currency}
                label={currency}
                pressed={currencies.includes(currency)}
                disabled={currencies.length === 1 && currencies.includes(currency)}
                onToggle={() => {
                  toggleCurrency(currency);
                }}
              />
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t('admin.setup.markets.defaultCurrency')}>
              <Select
                value={defaultCurrency}
                onValueChange={(value) => {
                  setDefaultCurrency(value as StoreCurrency);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {currencies.map((currency) => (
                    <SelectItem key={currency} value={currency}>
                      {currency}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label={t('admin.setup.markets.primaryMarket')}>
              <Select
                value={primaryMarket}
                onValueChange={(value) => {
                  setPrimaryMarket(value as MarketCountry);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MARKET_COUNTRY_CODES.map((code) => (
                    <SelectItem key={code} value={code}>
                      {formatCountryName(code)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-label-default">{t('admin.setup.markets.otherMarkets')}</span>
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label={t('admin.setup.markets.otherMarkets')}
            >
              {MARKET_COUNTRY_CODES.filter((code) => code !== primaryMarket).map((code) => (
                <ToggleChip
                  key={code}
                  label={formatCountryName(code)}
                  pressed={otherMarkets.includes(code)}
                  onToggle={() => {
                    setOtherMarkets((current) =>
                      current.includes(code)
                        ? current.filter((item) => item !== code)
                        : [...current, code],
                    );
                  }}
                />
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
      <div className="flex items-center justify-between">
        <Button variant="ghost" asChild>
          <Link to="/setup/$storeId/details" params={{ storeId: store.id }}>
            <Icon name="arrowL" size={16} />
            {t('admin.setup.back')}
          </Link>
        </Button>
        <Button type="submit" icon="arrowR" disabled={save.isPending}>
          {t('admin.setup.continue')}
        </Button>
      </div>
    </form>
  );
}

/**
 * Screen 05 (`/setup/$storeId/plan`).
 *
 * @returns The step.
 */
export function StorePlanPage(): React.JSX.Element {
  const storeId = useStoreIdParam();
  const query = useSetupStore(storeId);
  return <StoreGate query={query}>{(store) => <StorePlanForm store={store} />}</StoreGate>;
}

/**
 * The plan form (screen 05): monthly or yearly, three plans, and when the trial ends.
 * Recording the plan starts the trial; charging comes with billing (phase 5).
 *
 * @param props - The store.
 * @returns The form.
 * @see calculateMonthlyPrice - the yearly discount.
 */
function StorePlanForm({ store }: { readonly store: SetupStore }): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const options = useQuery({ queryKey: SETUP_OPTIONS_QUERY_KEY, queryFn: fetchSetupOptions });
  const [interval, setInterval] = useState<BillingInterval>(store.billingInterval ?? 'monthly');
  const [plan, setPlan] = useState<StorePlanId>(store.plan ?? 'pro');
  const save = useMutation({
    mutationFn: () => saveStorePlan(store.id, plan, interval),
    onSuccess: async (updated) => {
      queryClient.setQueryData(createStoreQueryKey(updated.id), updated);
      await queryClient.invalidateQueries({ queryKey: STORES_QUERY_KEY });
    },
  });
  useSaveAndExit(async () => {
    await save.mutateAsync();
  });
  if (!options.data) return <p className="text-muted-foreground">{t('common.loading')}</p>;
  const { plans, trialDays, yearlyDiscountPercent } = options.data;
  const trialEnd = store.trialEndsAt
    ? new Date(store.trialEndsAt)
    : new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000);
  return (
    <form
      className="flex w-full max-w-5xl flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        save
          .mutateAsync()
          .then(() => navigate({ to: '/setup/$storeId/ready', params: { storeId: store.id } }))
          .catch(() => undefined);
      }}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <StepHeading
          title={t('admin.setup.plan.title', { name: store.name })}
          description={t('admin.setup.plan.description', { days: trialDays })}
        />
        <div className="flex rounded-md bg-muted p-1" role="group">
          {(['monthly', 'yearly'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={interval === option}
              onClick={() => {
                setInterval(option);
              }}
              className={
                interval === option
                  ? 'flex items-center gap-2 rounded-sm bg-background px-3 py-1 text-body-small whitespace-nowrap shadow-xs'
                  : 'flex items-center gap-2 rounded-sm px-3 py-1 text-body-small whitespace-nowrap text-muted-foreground'
              }
            >
              {t(option === 'monthly' ? 'admin.setup.plan.monthly' : 'admin.setup.plan.yearly')}
              {option === 'yearly' && (
                <span className="text-label-default">
                  {t('admin.setup.plan.save', { percent: yearlyDiscountPercent })}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      <SetupErrorAlert error={save.error} />
      <ul className="grid gap-4 md:grid-cols-3">
        {plans.map((option) => {
          const chosen = plan === option.id;
          const features = t(`admin.setup.plan.features.${option.id}`).split('|');
          return (
            <li key={option.id}>
              <Card className={chosen ? 'h-full border-2 border-foreground' : 'h-full'}>
                <CardContent className="flex h-full flex-col gap-4 pt-6">
                  <div className="flex items-center justify-between">
                    <h2 className="text-heading-h5">{t(`admin.setup.plan.name.${option.id}`)}</h2>
                    {option.popular && <Badge>{t('admin.setup.plan.popular')}</Badge>}
                  </div>
                  <p className="flex items-baseline gap-1">
                    <span className="text-heading-h2" dir="ltr">
                      {formatCurrency(
                        locale,
                        calculateMonthlyPrice(option.monthlyPriceUsd, interval),
                        'USD',
                      )}
                    </span>
                    <span className="text-body-small text-muted-foreground">
                      {t('admin.setup.plan.perMonth')}
                    </span>
                  </p>
                  <p className="text-body-small text-muted-foreground">
                    {t(`admin.setup.plan.tagline.${option.id}`)}
                  </p>
                  <Button
                    type="button"
                    variant={chosen ? 'default' : 'outline'}
                    aria-pressed={chosen}
                    className="self-start"
                    onClick={() => {
                      setPlan(option.id);
                    }}
                  >
                    {chosen
                      ? t('admin.setup.plan.chosen')
                      : t('admin.setup.plan.choose', {
                          plan: t(`admin.setup.plan.name.${option.id}`),
                        })}
                  </Button>
                  <ul className="flex flex-col gap-2 border-t border-border pt-4 text-body-small">
                    {features.map((feature) => (
                      <li key={feature} className="flex items-center gap-2">
                        <Icon name="check" size={14} />
                        {feature}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" asChild>
          <Link to="/setup/$storeId/markets" params={{ storeId: store.id }}>
            <Icon name="arrowL" size={16} />
            {t('admin.setup.back')}
          </Link>
        </Button>
        <div className="flex items-center gap-3">
          <span className="text-body-small text-muted-foreground">
            {t('admin.setup.plan.noCharge', {
              date: formatDate(locale, trialEnd, { day: 'numeric', month: 'short' }),
            })}
          </span>
          <Button type="submit" icon="arrowR" disabled={save.isPending}>
            {t('admin.setup.continue')}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** One line of the "Finish setting up" list (screen 06). */
interface ChecklistItem {
  readonly label: keyof AdminCatalog;
  readonly hint: string;
  readonly done: boolean;
}

/**
 * Screen 06 (`/setup/$storeId/ready`): the store's address and trial, an honest checklist,
 * and the way into the admin. AI setup and the storefront preview arrive in later phases.
 *
 * @returns The page.
 */
export function StoreReadyPage(): React.JSX.Element {
  const storeId = useStoreIdParam();
  const query = useSetupStore(storeId);
  const options = useQuery({ queryKey: SETUP_OPTIONS_QUERY_KEY, queryFn: fetchSetupOptions });
  const { t } = useI18n<AdminCatalog>();
  return (
    <StoreGate query={query}>
      {(store) => {
        const planName = store.plan ? t(`admin.setup.plan.name.${store.plan}`) : '';
        const items: ChecklistItem[] = [
          {
            label: 'admin.setup.ready.details',
            hint: [t(`admin.setup.industry.${store.industry}`), store.country].join(' · '),
            done: true,
          },
          {
            label: 'admin.setup.ready.markets',
            hint: [store.languages.join(', ').toUpperCase(), store.currencies.join(', ')].join(
              ' · ',
            ),
            done: store.languages.length > 0,
          },
          { label: 'admin.setup.ready.plan', hint: planName, done: store.plan !== null },
          {
            label: 'admin.setup.ready.products',
            hint: t('admin.setup.ready.productsHint'),
            done: false,
          },
          { label: 'admin.setup.ready.theme', hint: t('admin.setup.ready.themeHint'), done: false },
          {
            label: 'admin.setup.ready.payments',
            hint: t('admin.setup.ready.paymentsHint'),
            done: false,
          },
        ];
        const done = items.filter((item) => item.done).length;
        return (
          <section className="flex w-full max-w-xl flex-col items-center gap-6 text-center">
            <span className="grid size-12 place-items-center rounded-full bg-success-subtle text-success">
              <Icon name="check" size={24} />
            </span>
            <div className="flex flex-col items-center gap-2">
              <h1 className="text-heading-h2">
                {t('admin.setup.ready.title', { name: store.name })}
              </h1>
              <div className="flex flex-wrap items-center justify-center gap-2 text-body-small text-muted-foreground">
                <Icon name="globe" size={14} />
                <span dir="ltr">{store.address}</span>
                {store.plan && (
                  <Badge variant="secondary">
                    {t('admin.setup.ready.trial', {
                      plan: planName,
                      days: options.data?.trialDays ?? 14,
                    })}
                  </Badge>
                )}
              </div>
            </div>
            <Card className="w-full text-start">
              <CardContent className="flex flex-col gap-4 pt-6">
                <div className="flex items-center justify-between">
                  <div className="flex flex-col">
                    <h2 className="text-label-default">{t('admin.setup.ready.finish')}</h2>
                    <span className="text-body-small text-muted-foreground">
                      {t('admin.setup.ready.doneCount', { done, total: items.length })}
                    </span>
                  </div>
                  <Badge variant="outline">{`${String(Math.round((done / items.length) * 100))}%`}</Badge>
                </div>
                <ul className="flex flex-col gap-3">
                  {items.map((item) => (
                    <li key={item.label} className="flex items-center gap-3">
                      <Icon
                        name={item.done ? 'ccheck' : 'circle'}
                        size={18}
                        className={item.done ? 'text-success' : 'text-muted-foreground'}
                      />
                      <div className="flex flex-col">
                        <span className="text-body-default">{t(item.label)}</span>
                        <span className="text-body-small text-muted-foreground">{item.hint}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
            <Button className="w-full" asChild>
              <Link to="/">
                <Icon name="arrowR" size={16} />
                {t('admin.setup.ready.goToAdmin')}
              </Link>
            </Button>
          </section>
        );
      }}
    </StoreGate>
  );
}
