/**
 * Joining a team from an invitation link (Figma 55): who invited you, the stores and roles
 * offered, then the way in that fits — a new person chooses a password, someone with an
 * account signs in, someone signed in with the invited address accepts at once, and someone
 * signed in with another address is told so.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { PERMISSION_AREAS } from '@zkzok/core/permissions/catalog';
import { formatDate, formatList } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Avatar, Badge, Button, EmptyState, FormField, Input, useToast } from '@zkzok/ui';
import { useState } from 'react';
import { AuthErrorAlert, AuthHeading, PasswordInput, PasswordRules } from './auth-parts.tsx';
import { AuthRequestError, fetchSession, signOut, signUpFromInvitation } from './auth.ts';
import { GraphqlRequestError } from './graphql-client.ts';
import type { AdminCatalog } from './messages.ts';
import { formatRoleName } from './permission-matrix.tsx';
import { SESSION_QUERY_KEY } from './session.ts';
import {
  acceptTeamInvitation,
  fetchInvitationPreview,
  type InvitationPreview,
  type InvitationPreviewStore,
} from './team-api.ts';
import { readInitials } from './team-dialogs.tsx';

/**
 * Reads the `$token` path parameter.
 *
 * @returns The token, or an empty string.
 */
function useInvitationTokenParam(): string {
  const params: { token?: unknown } = useParams({ strict: false });
  return typeof params.token === 'string' ? params.token : '';
}

/**
 * Sums up what a role reaches in a store, e.g. "Orders (view), Payouts & billing (edit)".
 *
 * @param t - The admin translator.
 * @param locale - The admin's language (list joining).
 * @param store - The store's grants.
 * @returns The summary.
 */
function describeStoreAccess(
  t: ReturnType<typeof useI18n<AdminCatalog>>['t'],
  locale: Parameters<typeof formatList>[0],
  store: InvitationPreviewStore,
): string {
  const parts = PERMISSION_AREAS.flatMap((area) => {
    const grant = store.permissions.find((row) => row.area === area);
    if (!grant || grant.level === 'none') return [];
    return [
      t('admin.invite.grant', {
        area: t(`admin.roles.area.${area}`),
        level: t(`admin.roles.column.${grant.level}`),
      }),
    ];
  });
  return formatList(locale, parts);
}

/**
 * Screen 55: the invitation page.
 *
 * @returns The page.
 */
export function AcceptInvitePage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const token = useInvitationTokenParam();
  const preview = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => fetchInvitationPreview(token),
    retry: false,
  });
  const session = useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: fetchSession });
  if (preview.error) {
    const invalid =
      preview.error instanceof GraphqlRequestError && preview.error.code === 'INVITATION_INVALID';
    return invalid ? (
      <EmptyState
        icon="mail"
        title={t('admin.invite.invalid.title')}
        description={t('admin.invite.invalid.body')}
      />
    ) : (
      <Alert variant="destructive" title={t('admin.team.error.unknown')} role="alert" />
    );
  }
  if (!preview.data || session.isPending) {
    return <p className="text-muted-foreground">{t('common.loading')}</p>;
  }
  return (
    <InvitationDetails token={token} preview={preview.data} viewerEmail={session.data?.email} />
  );
}

/** Props of `InvitationDetails`. */
interface InvitationDetailsProps {
  readonly token: string;
  readonly preview: InvitationPreview;
  /** The signed-in person's address, if anyone is signed in. */
  readonly viewerEmail: string | undefined;
}

/**
 * The invitation and the way in that fits the visitor.
 *
 * @param props - The token, what it offers, and who is signed in.
 * @returns The details and the action.
 */
function InvitationDetails({
  token,
  preview,
  viewerEmail,
}: InvitationDetailsProps): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [name, setName] = useState(preview.name ?? '');
  const [password, setPassword] = useState('');
  const sameAddress = viewerEmail?.toLowerCase() === preview.email.toLowerCase();
  const join = useMutation({
    mutationFn: async () => {
      if (viewerEmail === undefined) {
        await signUpFromInvitation({ token, name: name.trim(), password });
      }
      return acceptTeamInvitation(token);
    },
    onSuccess: async (accepted) => {
      await queryClient.invalidateQueries();
      showToast({
        variant: 'success',
        title: t('admin.invite.joined', { account: preview.accountName }),
      });
      await navigate({ to: accepted.twoFactorSetupRequired ? '/profile/two-factor' : '/' });
    },
  });
  const leave = useMutation({
    mutationFn: signOut,
    onSettled: () => {
      queryClient.setQueryData(SESSION_QUERY_KEY, null);
    },
  });
  const accountTaken = join.error instanceof AuthRequestError && join.error.code === 'USER_EXISTS';
  const redirect = `/invite/${encodeURIComponent(token)}`;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <Avatar initials={readInitials(preview.inviterName)} />
        <div className="flex flex-col">
          <span className="text-body-small text-muted-foreground">
            {t('admin.invite.invitedBy', { name: preview.inviterName })}
          </span>
          <span className="text-label-default">{preview.accountName}</span>
        </div>
      </div>
      <AuthHeading
        title={
          preview.name
            ? t('admin.invite.title', { name: preview.name })
            : t('admin.invite.titleAnonymous')
        }
        description={t('admin.invite.access')}
      />
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {preview.stores.map((store) => (
          <li key={store.storeId} className="flex items-center gap-3 px-3 py-2">
            <Avatar initials={readInitials(store.storeName)} size="sm" />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-body-default">{store.storeName}</span>
              <span className="text-body-small text-muted-foreground">
                {describeStoreAccess(t, locale, store)}
              </span>
            </div>
            <Badge variant="secondary">
              {formatRoleName(t, { template: store.roleTemplate, name: store.roleName })}
            </Badge>
          </li>
        ))}
      </ul>
      {preview.twoFactorRequired && <Alert variant="info" title={t('admin.invite.twoFactor')} />}
      {viewerEmail !== undefined && !sameAddress ? (
        <div className="flex flex-col gap-3">
          <Alert
            variant="warning"
            title={t('admin.invite.otherAccount', { current: viewerEmail, email: preview.email })}
          />
          <Button
            variant="outline"
            icon="logout"
            disabled={leave.isPending}
            onClick={() => {
              leave.mutate();
            }}
          >
            {t('admin.invite.signOut')}
          </Button>
        </div>
      ) : viewerEmail === undefined && (preview.hasAccount || accountTaken) ? (
        <div className="flex flex-col gap-3">
          <Alert variant="info" title={t('admin.invite.hasAccount', { email: preview.email })} />
          <Button asChild>
            <Link to="/sign-in" search={{ redirect }}>
              {t('admin.invite.signInToAccept')}
            </Link>
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            join.mutate();
          }}
        >
          {join.error instanceof AuthRequestError ? (
            <AuthErrorAlert error={join.error} />
          ) : (
            join.error && (
              <Alert
                variant="destructive"
                title={t(
                  join.error instanceof GraphqlRequestError &&
                    join.error.code === 'INVITATION_INVALID'
                    ? 'admin.invite.invalid.title'
                    : 'admin.team.error.unknown',
                )}
                role="alert"
              />
            )
          )}
          {viewerEmail === undefined && (
            <>
              <FormField label={t('admin.invite.email')}>
                <Input type="email" value={preview.email} readOnly dir="ltr" />
              </FormField>
              <FormField label={t('admin.invite.yourName')}>
                <Input
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                />
              </FormField>
              <FormField label={t('admin.invite.createPassword')}>
                <PasswordInput
                  value={password}
                  onChange={setPassword}
                  autoComplete="new-password"
                />
              </FormField>
              <PasswordRules password={password} />
            </>
          )}
          <Button type="submit" disabled={join.isPending}>
            {t('admin.invite.accept')}
          </Button>
        </form>
      )}
      <p className="text-body-small text-muted-foreground">
        {t('admin.invite.expires', {
          date: formatDate(locale, new Date(preview.expiresAt), { day: 'numeric', month: 'long' }),
        })}
      </p>
    </div>
  );
}
