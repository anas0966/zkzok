/**
 * Screen 126 · Merchants (P5-04): the accounts with their owner, stores, plans, countries,
 * status and verification; searched by name, email or domain; by tab and page.
 * @module platform-admin
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { formatRegionName, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Avatar,
  Badge,
  EmptyState,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
  readInitials,
} from '@zkzok/ui';
import { useDeferredValue, useState } from 'react';
import { requestPlatformGraphql } from './platform-api.ts';
import {
  PLATFORM_MERCHANTS_QUERY,
  type PlatformListPage,
  type PlatformMerchantRow,
} from './platform-documents.ts';
import type { PlatformCatalog } from './platform-messages.ts';
import {
  PlatformPageHeader,
  PlatformPager,
  VerificationBadge,
  formatPlanName,
} from './platform-parts.tsx';

/** The list's tabs, as the API names them. */
const MERCHANT_TABS = ['all', 'trial', 'verification', 'closed'] as const;

/** The order in which a merchant's most pressing verification is shown. */
const VERIFICATION_PRIORITY = [
  'submitted',
  'inReview',
  'actionNeeded',
  'rejected',
  'draft',
  'verified',
];

/**
 * Picks the verification to show for a merchant with several stores: the one that most
 * needs the platform.
 *
 * @param statuses - Its stores' verification statuses.
 * @returns The status to show, or `null` without stores.
 */
export function selectMerchantVerification(statuses: readonly string[]): string | null {
  return VERIFICATION_PRIORITY.find((status) => statuses.includes(status)) ?? null;
}

/**
 * Names a list of countries in the current language.
 *
 * @param locale - The language.
 * @param countries - The country codes.
 * @returns The names, joined.
 */
function formatCountryNames(locale: SupportedLocale, countries: readonly string[]): string {
  return countries.map((country) => formatRegionName(locale, country)).join('، ');
}

/**
 * One merchant's row.
 *
 * @param props - The merchant.
 * @returns The row.
 */
function MerchantRow({ merchant }: { readonly merchant: PlatformMerchantRow }): React.JSX.Element {
  const { t, locale } = useI18n<PlatformCatalog>();
  const verification = selectMerchantVerification(merchant.verificationStatuses);
  const status = merchant.closed ? 'closed' : merchant.inTrial ? 'trial' : 'active';
  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-3">
          <Avatar initials={readInitials(merchant.name)} />
          <div className="flex flex-col">
            <Link
              to="/merchants/$accountId"
              params={{ accountId: merchant.id }}
              className="font-medium hover:underline"
            >
              {merchant.name}
            </Link>
            <span className="text-xs text-muted-foreground">
              {merchant.ownerEmail ?? t('platform.common.none')}
            </span>
          </div>
        </div>
      </TableCell>
      <TableCell>{merchant.storeCount}</TableCell>
      <TableCell>
        <Badge variant="outline">
          {merchant.plans.length > 0
            ? merchant.plans.map((plan) => formatPlanName(t, plan)).join(' · ')
            : t('platform.merchants.noPlan')}
        </Badge>
      </TableCell>
      <TableCell>{formatCountryNames(locale, merchant.countries)}</TableCell>
      <TableCell>
        {verification ? <VerificationBadge status={verification} /> : t('platform.common.none')}
      </TableCell>
      <TableCell>
        <Badge variant={status === 'active' ? 'success' : 'secondary'}>
          {t(`platform.merchants.status.${status}`)}
        </Badge>
      </TableCell>
    </TableRow>
  );
}

/**
 * The merchants list.
 *
 * @returns The screen.
 */
export function MerchantsPage(): React.JSX.Element {
  const { t } = useI18n<PlatformCatalog>();
  const [tab, setTab] = useState<(typeof MERCHANT_TABS)[number]>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const deferredSearch = useDeferredValue(search.trim());
  const merchants = useQuery({
    queryKey: ['platformMerchants', tab, deferredSearch, page],
    queryFn: async () =>
      (
        await requestPlatformGraphql<{ platformMerchants: PlatformListPage<PlatformMerchantRow> }>(
          PLATFORM_MERCHANTS_QUERY,
          { tab, page, search: deferredSearch || null },
        )
      ).platformMerchants,
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PlatformPageHeader
        title={t('platform.merchants.title')}
        description={
          merchants.data ? t('platform.merchants.summary', { count: merchants.data.total }) : null
        }
      />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as (typeof MERCHANT_TABS)[number]);
          setPage(1);
        }}
      >
        <TabsList>
          {MERCHANT_TABS.map((name) => (
            <TabsTrigger key={name} value={name}>
              {t(`platform.merchants.tab.${name}`)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Input
        type="search"
        className="max-w-sm"
        aria-label={t('platform.merchants.search')}
        placeholder={t('platform.merchants.search')}
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(1);
        }}
      />
      {merchants.isPending ? (
        <Skeleton className="h-40" />
      ) : merchants.isError ? (
        <EmptyState icon="alert" title={t('platform.error.generic')} />
      ) : merchants.data.rows.length === 0 ? (
        <EmptyState icon="search" title={t('platform.merchants.empty')} />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('platform.merchants.column.account')}</TableHead>
                <TableHead>{t('platform.merchants.column.stores')}</TableHead>
                <TableHead>{t('platform.merchants.column.plan')}</TableHead>
                <TableHead>{t('platform.merchants.column.country')}</TableHead>
                <TableHead>{t('platform.merchants.column.verification')}</TableHead>
                <TableHead>{t('platform.merchants.column.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {merchants.data.rows.map((merchant) => (
                <MerchantRow key={merchant.id} merchant={merchant} />
              ))}
            </TableBody>
          </Table>
          <PlatformPager
            page={page}
            total={merchants.data.total}
            pageSize={merchants.data.pageSize}
            onPageChange={setPage}
          />
        </>
      )}
    </>
  );
}
