/**
 * Pieces shared by the account hub screens (07 stores, 08 subscriptions) and the store
 * switcher: the current account's stores, a store's status badge, and plan prices.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { STORE_PLANS, calculateMonthlyPrice, type StoreStatus } from '@zkzok/core/stores/catalog';
import { formatCurrency, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import { Badge, type BadgeProps } from '@zkzok/ui';
import { useCurrentAccount } from './current-account.ts';
import type { AdminCatalog } from './messages.ts';
import { STORES_QUERY_KEY } from './session.ts';
import { fetchMyStores, type SetupStore } from './setup-api.ts';

/** One day in milliseconds. */
const DAY_MS = 86_400_000;

/** The badge colour of each status. */
const STATUS_VARIANTS: Readonly<Record<StoreStatus, NonNullable<BadgeProps['variant']>>> = {
  setup: 'secondary',
  trial: 'warning',
  active: 'success',
  archived: 'outline',
};

/** The current account's stores. */
export interface AccountStores {
  readonly account: ReturnType<typeof useCurrentAccount>['account'];
  /** Every store of the account, archived ones included. */
  readonly stores: readonly SetupStore[];
  readonly isPending: boolean;
}

/**
 * Reads the stores of the account the admin is working in.
 *
 * @returns The account, its stores, and whether they are still loading.
 * @see useCurrentAccount - which account.
 */
export function useAccountStores(): AccountStores {
  const { account, isPending } = useCurrentAccount();
  const stores = useQuery({ queryKey: STORES_QUERY_KEY, queryFn: fetchMyStores });
  return {
    account,
    stores: (stores.data ?? []).filter((store) => store.accountId === account?.id),
    isPending: isPending || stores.isPending,
  };
}

/**
 * Counts the whole days left in a store's free trial.
 *
 * @param trialEndsAt - When it ends.
 * @param now - The current time.
 * @returns Days left, at least 0.
 */
function countTrialDaysLeft(trialEndsAt: string | null, now: Date = new Date()): number {
  if (trialEndsAt === null) return 0;
  return Math.max(0, Math.ceil((new Date(trialEndsAt).getTime() - now.getTime()) / DAY_MS));
}

/**
 * A store's status: "Setting up", "Trial · 9 days", "Live" or "Archived".
 *
 * @param props - The store.
 * @returns The badge.
 */
export function StoreStatusBadge({ store }: { readonly store: SetupStore }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <Badge variant={STATUS_VARIANTS[store.status]}>
      {store.status === 'trial'
        ? t('admin.stores.status.trialDays', { days: countTrialDaysLeft(store.trialEndsAt) })
        : t(`admin.stores.status.${store.status}`)}
    </Badge>
  );
}

/**
 * What a store's plan costs per month in USD (yearly plans at their discounted monthly rate).
 *
 * @param store - The store.
 * @returns The monthly amount, or 0 without a plan.
 * @see calculateMonthlyPrice - the discount.
 */
export function calculateStoreMonthlyUsd(store: SetupStore): number {
  const plan = STORE_PLANS.find((candidate) => candidate.id === store.plan);
  if (!plan) return 0;
  return calculateMonthlyPrice(plan.monthlyPriceUsd, store.billingInterval ?? 'monthly');
}

/**
 * A USD amount kept left-to-right, so Arabic text around it does not reorder "US$ 79.00".
 *
 * @param props - The amount.
 * @returns The amount.
 */
export function UsdAmount({ amount }: { readonly amount: number }): React.JSX.Element {
  const { locale } = useI18n<AdminCatalog>();
  return (
    <span dir="ltr" className="inline-block">
      {formatUsd(locale, amount)}
    </span>
  );
}

/**
 * Formats a USD amount in the admin's language.
 *
 * @param locale - The admin's language.
 * @param amount - Dollars.
 * @returns E.g. "$187.00".
 */
function formatUsd(locale: SupportedLocale, amount: number): string {
  return formatCurrency(locale, amount, 'USD');
}

/** Props of `ViewToggle`. */
interface ViewToggleProps<V extends string> {
  /** Names the group for assistive technology. */
  readonly label: string;
  readonly value: V;
  readonly onChange: (value: V) => void;
  /** Value and label pairs. */
  readonly options: readonly (readonly [V, string])[];
}

/**
 * A two-way switch between views (Grid / List, Monthly / Yearly): pressed buttons in a
 * labelled group, since nothing below is a tab panel.
 *
 * @param props - Label, value, change handler and options.
 * @returns The group.
 */
export function ViewToggle<V extends string>({
  label,
  value,
  onChange,
  options,
}: ViewToggleProps<V>): React.JSX.Element {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg bg-muted p-1">
      {options.map(([optionValue, optionLabel]) => (
        <button
          key={optionValue}
          type="button"
          aria-pressed={optionValue === value}
          className="rounded-md px-3 py-1 text-label-default text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
          onClick={() => {
            onChange(optionValue);
          }}
        >
          {optionLabel}
        </button>
      ))}
    </div>
  );
}
