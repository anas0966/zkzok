/**
 * The payment apps on settings · payments (Figma 40, P5-05): each card app of the App Store,
 * active in the store or not installed, opening its page to manage or install it. Cards are
 * taken only through these apps (ADR-0030); the store needs its business verification first.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import { Badge, Button, Card, CardContent } from '@zkzok/ui';
import { AppIcon, readAppText } from './apps-page.tsx';
import { buildStoreAppsQueryKey, requestStoreApps, type StoreAppEntry } from './apps-api.ts';
import { loadAppsCatalog, type AppsCatalog } from './messages.ts';

/**
 * Tells an installed payment app's state: active, or waiting for its owner's approval of
 * what it asks now.
 *
 * @param entry - The app and its installation.
 * @returns `active`, `approval` or `notInstalled`.
 */
export function readPaymentAppState(entry: StoreAppEntry): 'active' | 'approval' | 'notInstalled' {
  if (!entry.installation) return 'notInstalled';
  return entry.installation.missingAccess.length > 0 ? 'approval' : 'active';
}

/** Each state's badge. */
const STATE_VARIANTS = {
  active: 'success',
  approval: 'warning',
  notInstalled: 'outline',
} as const;

/**
 * The payment app cards (40).
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The cards, in the App Store's order.
 */
export function PaymentAppCards({ storeId }: { readonly storeId: string }): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadAppsCatalog}>
      <PaymentAppList storeId={storeId} />
    </I18nScope>
  );
}

/**
 * The cards themselves, once the apps' texts are here.
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The cards.
 */
function PaymentAppList({ storeId }: { readonly storeId: string }): React.JSX.Element | null {
  const { t } = useI18n<AppsCatalog>();
  const apps = useQuery({
    queryKey: buildStoreAppsQueryKey(storeId),
    queryFn: () => requestStoreApps(storeId),
  });
  if (!apps.data) return null;
  const payments = apps.data.filter((entry) => entry.listing.category === 'payments');
  return (
    <>
      {payments.map((entry) => {
        const state = readPaymentAppState(entry);
        return (
          <Card key={entry.listing.id}>
            <CardContent className="flex flex-wrap items-center gap-4 pt-5">
              <AppIcon name={entry.listing.name} />
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-body-semibold">{entry.listing.name}</span>
                  <Badge variant={STATE_VARIANTS[state]}>{t(`apps.payments.state.${state}`)}</Badge>
                </span>
                <span className="text-body-small text-muted-foreground">
                  {readAppText(t, entry.listing.id, 'summary')}
                </span>
              </div>
              <Button asChild variant={state === 'notInstalled' ? 'default' : 'outline'}>
                <Link to="/s/$storeId/apps/$appId" params={{ storeId, appId: entry.listing.id }}>
                  {t(state === 'notInstalled' ? 'apps.payments.install' : 'apps.payments.manage')}
                </Link>
              </Button>
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}
