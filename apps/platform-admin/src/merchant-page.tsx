/**
 * Screen 127 · A merchant (P5-04): its owner and its stores, each with its plan, country and
 * verification, and the way to the verification's review (127b).
 * @module platform-admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { formatRegionName } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@zkzok/ui';
import { requestPlatformGraphql } from './platform-api.ts';
import {
  PLATFORM_MERCHANT_QUERY,
  type PlatformMerchantDetail,
  type PlatformMerchantStore,
} from './platform-documents.ts';
import type { PlatformCatalog } from './platform-messages.ts';
import { PlatformPageHeader, VerificationBadge, formatPlanName } from './platform-parts.tsx';

/**
 * One store's row.
 *
 * @param props - The store.
 * @returns The row.
 */
function MerchantStoreRow({ store }: { readonly store: PlatformMerchantStore }): React.JSX.Element {
  const { t, locale, formatDate } = useI18n<PlatformCatalog>();
  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col">
          <span className="font-medium">{store.name}</span>
          <span className="text-xs text-muted-foreground">
            {store.primaryHost ?? store.subdomain}
          </span>
        </div>
      </TableCell>
      <TableCell>
        {store.archivedAt ? (
          <Badge variant="secondary">{t('platform.merchant.archived')}</Badge>
        ) : store.trialEndsAt && new Date(store.trialEndsAt) > new Date() ? (
          t('platform.merchant.trialEnds', { date: formatDate(new Date(store.trialEndsAt)) })
        ) : store.plan ? (
          formatPlanName(t, store.plan)
        ) : (
          t('platform.merchants.noPlan')
        )}
      </TableCell>
      <TableCell>{formatRegionName(locale, store.country)}</TableCell>
      <TableCell>
        <VerificationBadge status={store.verificationStatus} />
      </TableCell>
      <TableCell className="text-end">
        <Button variant="outline" asChild>
          <Link to="/stores/$storeId/review" params={{ storeId: store.id }}>
            {t('platform.merchant.review')}
          </Link>
        </Button>
      </TableCell>
    </TableRow>
  );
}

/**
 * The merchant's page.
 *
 * @param props - The merchant's account.
 * @returns The screen.
 */
export function MerchantPage({ accountId }: { readonly accountId: string }): React.JSX.Element {
  const { t, formatDate } = useI18n<PlatformCatalog>();
  const merchant = useQuery({
    queryKey: ['platformMerchant', accountId],
    queryFn: async () =>
      (
        await requestPlatformGraphql<{ platformMerchant: PlatformMerchantDetail | null }>(
          PLATFORM_MERCHANT_QUERY,
          { id: accountId },
        )
      ).platformMerchant,
  });
  if (merchant.isPending) return <Skeleton className="h-60" />;
  if (merchant.isError) return <EmptyState icon="alert" title={t('platform.error.generic')} />;
  if (!merchant.data) return <EmptyState icon="search" title={t('platform.merchant.notFound')} />;
  const { name, ownerEmail, ownerName, createdAt, stores } = merchant.data;
  return (
    <>
      <Link to="/merchants" className="text-sm text-muted-foreground hover:underline">
        {t('platform.merchant.back')}
      </Link>
      <PlatformPageHeader
        title={name}
        description={t('platform.merchant.meta', {
          email: ownerEmail ?? ownerName ?? t('platform.common.none'),
          date: formatDate(new Date(createdAt)),
          count: stores.length,
        })}
      />
      <Card>
        <CardHeader title={t('platform.merchant.stores')} />
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('platform.merchant.column.store')}</TableHead>
                <TableHead>{t('platform.merchant.column.plan')}</TableHead>
                <TableHead>{t('platform.merchant.column.country')}</TableHead>
                <TableHead>{t('platform.merchant.column.verification')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {stores.map((store) => (
                <MerchantStoreRow key={store.id} store={store} />
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
