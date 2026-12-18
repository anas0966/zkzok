/**
 * Authenticator-app two-factor screens (Figma 53 and 54): the setup inside the admin, the
 * second sign-in step on the guest layout, and the backup-code list both use.
 * @module admin
 */
import { readSafeRedirectPath } from '@zkzok/ui/paths';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Badge, Button, Checkbox, FormField, Input } from '@zkzok/ui';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { AuthErrorAlert, AuthHeading, CodeInput, PasswordInput } from './auth-parts.tsx';
import {
  confirmTwoFactorSetup,
  enableTwoFactor,
  readTotpSecret,
  verifyBackupCode,
  verifyTwoFactorCode,
  type TwoFactorEnrollment,
} from './auth.ts';
import type { AdminCatalog } from './messages.ts';
import { readSignInSearch } from './search.ts';
import { SESSION_QUERY_KEY } from './session.ts';

/** Name of the downloaded backup-code file. */
const BACKUP_CODES_FILE = 'zkzok-backup-codes.txt';

/**
 * The backup codes, shown once: a grid with copy and download (screen 53 step 2, and new
 * codes from the security settings).
 *
 * @param props - The codes.
 * @returns The list and its actions.
 */
export function BackupCodeList({
  codes,
}: {
  readonly codes: readonly string[];
}): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  return (
    <div className="flex flex-col gap-3">
      <ul
        dir="ltr"
        aria-label={t('admin.twoFactorSetup.codesTitle')}
        className="grid grid-cols-2 gap-2 rounded-md border border-border bg-muted p-4 font-mono text-body-default"
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          icon={copied ? 'check' : 'copy'}
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true);
            });
          }}
        >
          {t(copied ? 'admin.twoFactorSetup.copied' : 'admin.twoFactorSetup.copyCodes')}
        </Button>
        <Button
          type="button"
          variant="outline"
          icon="dl"
          onClick={() => {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(new Blob([`${text}\n`], { type: 'text/plain' }));
            link.download = BACKUP_CODES_FILE;
            link.click();
            URL.revokeObjectURL(link.href);
          }}
        >
          {t('admin.twoFactorSetup.downloadCodes')}
        </Button>
      </div>
    </div>
  );
}

/** Where the setup is: password, then scan and confirm (step 1), then backup codes (step 2). */
type SetupStage =
  | { readonly stage: 'password' }
  | { readonly stage: 'scan'; readonly enrollment: TwoFactorEnrollment }
  | { readonly stage: 'codes'; readonly enrollment: TwoFactorEnrollment };

/**
 * Screen 53: turn on two-factor. The password unlocks a new secret; a correct code from the
 * app turns it on; the backup codes are then shown once.
 *
 * @returns The page.
 * @see enableTwoFactor - step 1.
 * @see confirmTwoFactorSetup - completes step 1.
 */
export function TwoFactorSetupPage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [state, setState] = useState<SetupStage>({ stage: 'password' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [keyCopied, setKeyCopied] = useState(false);
  const enable = useMutation({
    mutationFn: () => enableTwoFactor(password),
    onSuccess: (enrollment) => {
      setPassword('');
      setState({ stage: 'scan', enrollment });
    },
  });
  const confirm = useMutation({
    mutationFn: () => confirmTwoFactorSetup(code),
    onSuccess: async () => {
      if (state.stage === 'scan') setState({ stage: 'codes', enrollment: state.enrollment });
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
    },
  });
  const step = state.stage === 'codes' ? 2 : 1;
  return (
    <section className="mx-auto flex w-full max-w-md flex-col gap-6">
      <Badge variant="outline" className="self-start">
        {t('admin.twoFactorSetup.step', { step })}
      </Badge>
      {state.stage !== 'codes' ? (
        <AuthHeading
          title={t('admin.twoFactorSetup.title')}
          description={t('admin.twoFactorSetup.description')}
        />
      ) : (
        <AuthHeading
          title={t('admin.twoFactorSetup.codesTitle')}
          description={t('admin.twoFactorSetup.codesDescription')}
        />
      )}
      {state.stage === 'password' && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            enable.mutate();
          }}
        >
          <AuthErrorAlert error={enable.error} />
          <FormField
            label={t('admin.auth.password')}
            helper={t('admin.twoFactorSetup.passwordIntro')}
          >
            <PasswordInput
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
            />
          </FormField>
          <Button type="submit" className="self-start" disabled={enable.isPending}>
            {t('admin.twoFactorSetup.continue')}
          </Button>
        </form>
      )}
      {state.stage === 'scan' && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            confirm.mutate();
          }}
        >
          <AuthErrorAlert error={confirm.error} />
          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border p-4">
            <QRCodeSVG
              value={state.enrollment.totpUri}
              size={128}
              title={t('admin.twoFactorSetup.qrLabel')}
              className="rounded-sm bg-background p-1"
            />
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-label-default">{t('admin.twoFactorSetup.scan')}</span>
              <span className="text-body-small text-muted-foreground">
                {t('admin.twoFactorSetup.apps')}
              </span>
              <span className="text-body-small text-muted-foreground">
                {t('admin.twoFactorSetup.orKey')}
              </span>
              <div className="flex items-center gap-2">
                <code dir="ltr" className="rounded-sm bg-muted px-2 py-1 font-mono text-body-small">
                  {readTotpSecret(state.enrollment.totpUri)}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  icon={keyCopied ? 'check' : 'copy'}
                  onClick={() => {
                    const secret = readTotpSecret(state.enrollment.totpUri).replaceAll(' ', '');
                    void navigator.clipboard.writeText(secret).then(() => {
                      setKeyCopied(true);
                    });
                  }}
                >
                  {t(keyCopied ? 'admin.twoFactorSetup.copied' : 'admin.twoFactorSetup.copyKey')}
                </Button>
              </div>
            </div>
          </div>
          <FormField label={t('admin.twoFactorSetup.codeLabel')}>
            <CodeInput value={code} onChange={setCode} />
          </FormField>
          <Button
            type="submit"
            className="self-start"
            disabled={confirm.isPending || code.length !== 6}
          >
            {t('admin.twoFactorSetup.verify')}
          </Button>
        </form>
      )}
      {state.stage === 'codes' && (
        <>
          <Alert variant="success" title={t('admin.twoFactorSetup.enabled')} role="status" />
          <BackupCodeList codes={state.enrollment.backupCodes} />
          <Button
            className="self-start"
            onClick={() => {
              void navigate({ to: '/profile' });
            }}
          >
            {t('admin.twoFactorSetup.done')}
          </Button>
        </>
      )}
    </section>
  );
}

/**
 * Screen 54: the second sign-in step. A code from the app, or a backup code; optionally
 * trust this browser for 30 days. Codes by WhatsApp are deferred (phase 1 decision).
 *
 * @returns The page.
 * @see verifyTwoFactorCode - app code.
 * @see verifyBackupCode - backup code.
 */
export function TwoFactorChallengePage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const search = readSignInSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [useBackup, setUseBackup] = useState(false);
  const [code, setCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(true);
  const verify = useMutation({
    mutationFn: () =>
      useBackup ? verifyBackupCode(code, trustDevice) : verifyTwoFactorCode(code, trustDevice),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      await navigate({ to: readSafeRedirectPath(search.redirect) });
    },
  });
  return (
    <>
      <AuthHeading
        title={t('admin.auth.twoFactor.title')}
        description={t(
          useBackup ? 'admin.auth.twoFactor.backupDescription' : 'admin.auth.twoFactor.description',
        )}
      />
      <AuthErrorAlert error={verify.error} />
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          verify.mutate();
        }}
      >
        <FormField
          label={t(useBackup ? 'admin.auth.twoFactor.backupCode' : 'admin.auth.twoFactor.code')}
        >
          {useBackup ? (
            <Input
              value={code}
              required
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              onChange={(event) => {
                setCode(event.target.value);
              }}
            />
          ) : (
            <CodeInput value={code} onChange={setCode} />
          )}
        </FormField>
        <Checkbox
          label={t('admin.auth.twoFactor.trustDevice')}
          checked={trustDevice}
          onCheckedChange={(checked) => {
            setTrustDevice(checked === true);
          }}
        />
        <Button
          type="submit"
          className="self-start"
          disabled={verify.isPending || (!useBackup && code.length !== 6) || !code}
        >
          {t('admin.auth.twoFactor.submit')}
        </Button>
      </form>
      <div className="flex flex-col gap-2 border-t border-border pt-4 text-body-small">
        <span className="text-muted-foreground">{t('admin.auth.twoFactor.trouble')}</span>
        <Button
          type="button"
          variant="ghost"
          icon={useBackup ? 'mobile' : 'key'}
          className="h-auto self-start px-0 hover:bg-transparent"
          onClick={() => {
            setUseBackup((backup) => !backup);
            setCode('');
            verify.reset();
          }}
        >
          {t(useBackup ? 'admin.auth.twoFactor.useApp' : 'admin.auth.twoFactor.useBackup')}
        </Button>
        <span className="text-muted-foreground">{t('admin.auth.twoFactor.askOwner')}</span>
      </div>
    </>
  );
}
