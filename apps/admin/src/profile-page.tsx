/**
 * My profile (Figma 84). P1-03 brings its "Sign-in & security" card: two-factor status,
 * new backup codes, turning it off, and passkeys (84b). The rest of the screen arrives with its own task.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  DialogTrigger,
  FormField,
} from '@zkzok/ui';
import { useState } from 'react';
import { AuthErrorAlert, PasswordInput } from './auth-parts.tsx';
import { disableTwoFactor, fetchSession, replaceBackupCodes } from './auth.ts';
import type { AdminCatalog } from './messages.ts';
import { PasskeysDialog, usePasskeys } from './passkeys-dialog.tsx';
import { SESSION_QUERY_KEY } from './session.ts';
import { BackupCodeList } from './two-factor-pages.tsx';

/** Props of `PasswordConfirmDialog`. */
interface PasswordConfirmDialogProps {
  /** The button that opens the dialog. */
  readonly trigger: React.JSX.Element;
  readonly title: string;
  readonly description: string;
  /** Destructive styling for actions that weaken security. */
  readonly destructive?: boolean;
  /** Runs with the password; its result is handed to `renderResult`. */
  readonly onConfirm: (password: string) => Promise<readonly string[] | undefined>;
  /** What to show after success (e.g. the new backup codes); the dialog closes when absent. */
  readonly renderResult?: (result: readonly string[]) => React.JSX.Element;
}

/**
 * A dialog that asks for the current password before a sensitive change, then shows the
 * result or closes.
 *
 * @param props - Trigger, texts, action and result view.
 * @returns The dialog and its trigger.
 */
function PasswordConfirmDialog({
  trigger,
  title,
  description,
  destructive = false,
  onConfirm,
  renderResult,
}: PasswordConfirmDialogProps): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const action = useMutation({
    mutationFn: () => onConfirm(password),
    onSuccess: (result) => {
      setPassword('');
      if (!result || !renderResult) setOpen(false);
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          action.reset();
          setPassword('');
        }
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={title} description={description} closeLabel={t('common.close')}>
        {action.data && renderResult ? (
          renderResult(action.data)
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              action.mutate();
            }}
          >
            <AuthErrorAlert error={action.error} />
            <FormField label={t('admin.auth.password')}>
              <PasswordInput
                value={password}
                onChange={setPassword}
                autoComplete="current-password"
              />
            </FormField>
            <Button
              type="submit"
              variant={destructive ? 'destructive' : 'default'}
              className="self-end"
              disabled={action.isPending || !password}
            >
              {t('admin.profile.security.confirm')}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The "Sign-in & security" card: two-factor on or off, and what can be done about it.
 *
 * @returns The card.
 * @see TwoFactorSetupPage - turning it on.
 */
function SecurityCard(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const queryClient = useQueryClient();
  const session = useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: fetchSession });
  const [turnedOff, setTurnedOff] = useState(false);
  const enabled = session.data?.twoFactorEnabled === true;
  const passkeys = usePasskeys();
  return (
    <Card className="max-w-md">
      <CardHeader title={t('admin.profile.security.title')} />
      <CardContent className="flex flex-col gap-3">
        {turnedOff && !enabled && (
          <Alert variant="success" title={t('admin.profile.security.offDone')} role="status" />
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="text-body-default text-muted-foreground">
            {t('admin.profile.security.twoFactor')}
          </span>
          <Badge variant={enabled ? 'success' : 'secondary'}>
            {t(enabled ? 'admin.profile.security.on' : 'admin.profile.security.off')}
          </Badge>
        </div>
        {enabled ? (
          <div className="flex flex-wrap gap-2">
            <PasswordConfirmDialog
              trigger={
                <Button variant="outline" icon="refresh">
                  {t('admin.profile.security.newCodes')}
                </Button>
              }
              title={t('admin.profile.security.newCodesTitle')}
              description={t('admin.profile.security.newCodesDescription')}
              onConfirm={replaceBackupCodes}
              renderResult={(codes) => <BackupCodeList codes={codes} />}
            />
            <PasswordConfirmDialog
              trigger={
                <Button variant="ghost" icon="shield">
                  {t('admin.profile.security.turnOff')}
                </Button>
              }
              title={t('admin.profile.security.turnOffTitle')}
              description={t('admin.profile.security.turnOffDescription')}
              destructive
              onConfirm={async (password) => {
                await disableTwoFactor(password);
                setTurnedOff(true);
                await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
                return undefined;
              }}
            />
          </div>
        ) : (
          <Button variant="outline" icon="shield" className="self-start" asChild>
            <Link to="/profile/two-factor">{t('admin.profile.security.turnOn')}</Link>
          </Button>
        )}
        <div className="h-px bg-border" />
        <div className="flex items-center justify-between gap-2">
          <span className="text-body-default text-muted-foreground">
            {t('admin.profile.security.passkey')}
          </span>
          <Badge variant="secondary">
            {t('admin.profile.security.passkeyCount', { count: passkeys.data?.length ?? 0 })}
          </Badge>
        </div>
        <PasskeysDialog />
      </CardContent>
    </Card>
  );
}

/**
 * Screen 84, "My profile": personal settings that follow the person across accounts.
 *
 * @returns The page.
 */
export function ProfilePage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('admin.profile.title')}</h1>
        <p className="text-body-default text-muted-foreground">{t('admin.profile.description')}</p>
      </div>
      <SecurityCard />
    </section>
  );
}
