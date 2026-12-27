/**
 * The payment apps on settings · payments (Figma 40, P5-05, P5-06): each card app of the App
 * Store with its state in the store (connected and its mode, installed but not connected, a
 * refused connection, a currency it does not charge in, or not installed), opening its page
 * to connect or install it. Cards are taken only through these apps (ADR-0030); the store
 * needs its business verification first.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import { Badge, Button, Card, CardContent } from '@zkzok/ui';
import { AppIcon, readAppText } from './app-parts.tsx';
import {
  buildPaymentConnectionsQueryKey,
  buildStoreAppsQueryKey,
  requestPaymentConnections,
  requestStoreApps,
  type PaymentAppConnectionRecord,
  type StoreAppEntry,
} from './apps-api.ts';
import { loadAppsCatalog, type AppsCatalog } from './messages.ts';

/** A payment app's state on its card (40). */
export type PaymentAppState =
  'connected' | 'notConnected' | 'error' | 'currency' | 'approval' | 'notInstalled';

/**
 * Tells a payment app's state in the store: not installed, waiting for its owner's approval of
 * what it asks now, not connected with keys yet, refused at its last check, connected but not
 * charging in the store's currency, or connected.
 *
 * @param entry - The app and its installation.
 * @param connection - Its connection with the merchant's keys, if any (P5-06).
 * @param currency - The store's currency.
 * @returns The state.
 */
export function readPaymentAppState(
  entry: StoreAppEntry,
  connection: PaymentAppConnectionRecord | undefined,
  currency: string,
): PaymentAppState {
  if (!entry.installation) return 'notInstalled';
  if (entry.installation.missingAccess.length > 0) return 'approval';
  if (!connection) return 'notConnected';
  if (connection.status === 'error') return 'error';
  return connection.currencies.includes(currency) ? 'connected' : 'currency';
}

/** Each state's badge. */
const STATE_VARIANTS = {
  connected: 'success',
  notConnected: 'outline',
  error: 'destructive',
  currency: 'warning',
  approval: 'warning',
  notInstalled: 'outline',
} as const satisfies Record<PaymentAppState, string>;

/** Each state's button: install, connect, or manage the connection. */
const ACTION_LABELS = {
  connected: 'apps.payments.manage',
  notConnected: 'apps.payments.connect',
  error: 'apps.payments.manage',
  currency: 'apps.payments.manage',
  approval: 'apps.payments.manage',
  notInstalled: 'apps.payments.install',
} as const satisfies Record<PaymentAppState, string>;

/**
 * The payment app cards (40).
 *
 * @param props - The store and its currency.
 * @param props.storeId - The store.
 * @param props.currency - The store's currency.
 * @returns The cards, in the App Store's order.
 */
export function PaymentAppCards({
  storeId,
  currency,
}: {
  readonly storeId: string;
  readonly currency: string;
}): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadAppsCatalog}>
      <PaymentAppList storeId={storeId} currency={currency} />
    </I18nScope>
  );
}

/**
 * The cards themselves, once the apps' texts are here.
 *
 * @param props - The store and its currency.
 * @param props.storeId - The store.
 * @param props.currency - The store's currency.
 * @returns The cards.
 */
function PaymentAppList({
  storeId,
  currency,
}: {
  readonly storeId: string;
  readonly currency: string;
}): React.JSX.Element | null {
  const { t } = useI18n<AppsCatalog>();
  const apps = useQuery({
    queryKey: buildStoreAppsQueryKey(storeId),
    queryFn: () => requestStoreApps(storeId),
  });
  const connections = useQuery({
    queryKey: buildPaymentConnectionsQueryKey(storeId),
    queryFn: () => requestPaymentConnections(storeId),
  });
  if (!apps.data || !connections.data) return null;
  const payments = apps.data.filter((entry) => entry.listing.category === 'payments');
  return (
    <>
      {payments.map((entry) => {
        const connection = connections.data.find((row) => row.appId === entry.listing.id);
        const state = readPaymentAppState(entry, connection, currency);
        return (
          <Card key={entry.listing.id}>
            <CardContent className="flex flex-wrap items-center gap-4 pt-5">
              <AppIcon name={entry.listing.name} />
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-body-semibold">{entry.listing.name}</span>
                  <Badge variant={STATE_VARIANTS[state]}>{t(`apps.payments.state.${state}`)}</Badge>
                  {connection?.mode === 'test' && (
                    <Badge variant="warning">{t('apps.connect.mode.test')}</Badge>
                  )}
                </span>
                <span className="text-body-small text-muted-foreground">
                  {readAppText(t, entry.listing.id, 'summary')}
                </span>
              </div>
              <Button
                asChild
                variant={
                  state === 'notInstalled' || state === 'notConnected' ? 'default' : 'outline'
                }
              >
                <Link to="/s/$storeId/apps/$appId" params={{ storeId, appId: entry.listing.id }}>
                  {t(ACTION_LABELS[state])}
                </Link>
              </Button>
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}
