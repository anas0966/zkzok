/**
 * The platform admin's sign-in (P5-04, ADR-0029): a passkey only. A staff member already
 * signed in goes straight to the merchants.
 * @module platform-admin
 */
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Button, Card, CardContent, CardHeader } from '@zkzok/ui';
import { useState } from 'react';
import { PlatformRequestError, canUsePasskeys, signInStaffWithPasskey } from './platform-api.ts';
import type { PlatformCatalog, PlatformMessageKey } from './platform-messages.ts';
import { STAFF_VIEWER_KEY, useStaffViewerQuery } from './platform-parts.tsx';

/**
 * Picks the message for a failed passkey sign-in.
 *
 * @param error - What the sign-in threw.
 * @returns The message key.
 */
function describeSignInError(error: unknown): PlatformMessageKey {
  const code = error instanceof PlatformRequestError ? error.code : '';
  return code === 'PASSKEY_CANCELLED' ? 'platform.signIn.cancelled' : 'platform.signIn.failed';
}

/**
 * The sign-in page.
 *
 * @returns The page.
 */
export function StaffSignInPage(): React.JSX.Element {
  const { t } = useI18n<PlatformCatalog>();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const viewer = useStaffViewerQuery();
  const [failure, setFailure] = useState<PlatformMessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  if (viewer.isSuccess) return <Navigate to="/merchants" />;
  const supported = canUsePasskeys();
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted p-6">
      <Card className="w-full max-w-sm">
        <CardHeader
          title={t('platform.signIn.title')}
          description={t('platform.signIn.description')}
        />
        <CardContent className="flex flex-col gap-4">
          {!supported ? <Alert variant="warning" title={t('platform.signIn.unsupported')} /> : null}
          {failure ? <Alert variant="destructive" title={t(failure)} /> : null}
          <Button
            icon="lock"
            disabled={!supported || busy}
            onClick={() => {
              setBusy(true);
              setFailure(null);
              signInStaffWithPasskey()
                .then(async () => {
                  await queryClient.invalidateQueries({ queryKey: STAFF_VIEWER_KEY });
                  await navigate({ to: '/merchants' });
                })
                .catch((error: unknown) => {
                  setFailure(describeSignInError(error));
                })
                .finally(() => {
                  setBusy(false);
                });
            }}
          >
            {t('platform.signIn.button')}
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
