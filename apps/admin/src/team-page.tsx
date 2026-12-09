/**
 * The team (Figma 09): members with their stores and roles, two-factor and last activity,
 * search and filters, CSV export, and pending invitations. Actions per member: edit access,
 * remove, transfer ownership (owner only, 09b). "Activity log" arrives with P1-07.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { formatDate, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Icon,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '@zkzok/ui';
import { useMemo, useState } from 'react';
import type { AdminCatalog } from './messages.ts';
import { formatRoleName } from './permission-matrix.tsx';
import {
  ACCOUNTS_QUERY_KEY,
  createRolesQueryKey,
  fetchAccountRoles,
  fetchMyAccounts,
  type AccountRole,
} from './roles-api.ts';
import { SESSION_QUERY_KEY, STORES_QUERY_KEY } from './session.ts';
import { fetchSession } from './auth.ts';
import { fetchMyStores } from './setup-api.ts';
import {
  fetchTeamInvitations,
  fetchTeamMembers,
  resendTeamInvitation,
  revokeTeamInvitation,
  type TeamInvitation,
  type TeamMember,
} from './team-api.ts';
import {
  InviteMemberDialog,
  MemberAccessDialog,
  RemoveMemberDialog,
  TransferOwnershipDialog,
  createTeamQueryKey,
  readInitials,
  readTeamErrorKey,
  type TeamStore,
} from './team-dialogs.tsx';

/** Lets spreadsheets read the CSV as UTF-8 (Arabic names). */
const CSV_BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

/** Members per page. */
const PAGE_SIZE = 20;

/** "Nov 28, 14:05": dates in the team lists. */
const DATE_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
};

/** Which dialog is open, and for whom. */
type OpenDialog =
  | { readonly kind: 'invite' }
  | { readonly kind: 'access' | 'remove'; readonly member: TeamMember }
  | { readonly kind: 'transfer'; readonly member: TeamMember | undefined };

/**
 * Quotes one CSV cell, neutralising spreadsheet formulas (a cell starting with = + - @).
 *
 * @param value - The text.
 * @returns The quoted cell.
 */
function formatCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * Builds the CSV of the listed members (screen 09 "Export").
 *
 * @param members - The members shown.
 * @param headings - Column titles, in the admin's language.
 * @param describeStores - Their stores and roles as one cell.
 * @returns The CSV text, with a BOM so spreadsheets read Arabic correctly.
 */
function buildTeamCsv(
  members: readonly TeamMember[],
  headings: readonly string[],
  describeStores: (member: TeamMember) => string,
): string {
  const rows = members.map((member) => [
    member.name,
    member.email,
    describeStores(member),
    member.twoFactorEnabled ? 'on' : 'off',
    member.lastActiveAt ?? '',
  ]);
  return `${CSV_BYTE_ORDER_MARK}${[headings, ...rows].map((row) => row.map(formatCsvCell).join(',')).join('\r\n')}\r\n`;
}

/**
 * Offers a text file to the browser's downloads.
 *
 * @param name - The file name.
 * @param text - Its content.
 * @returns Nothing.
 */
function downloadTextFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Formats a moment for the team lists.
 *
 * @param locale - The admin's language.
 * @param value - An ISO date.
 * @returns The formatted date and time.
 */
function formatTeamDate(locale: SupportedLocale, value: string): string {
  return formatDate(locale, new Date(value), DATE_TIME_FORMAT);
}

/**
 * Screen 09: the account's team.
 *
 * @returns The page.
 */
export function TeamPage(): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  const accounts = useQuery({ queryKey: ACCOUNTS_QUERY_KEY, queryFn: fetchMyAccounts });
  const account = accounts.data?.[0];
  const accountId = account?.id ?? '';
  const session = useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: fetchSession });
  const members = useQuery({
    queryKey: [...createTeamQueryKey(accountId), 'members'],
    queryFn: () => fetchTeamMembers(accountId),
    enabled: account !== undefined,
  });
  const invitations = useQuery({
    queryKey: [...createTeamQueryKey(accountId), 'invitations'],
    queryFn: () => fetchTeamInvitations(accountId),
    enabled: account !== undefined,
  });
  const roles = useQuery({
    queryKey: createRolesQueryKey(accountId),
    queryFn: () => fetchAccountRoles(accountId),
    enabled: account !== undefined,
  });
  const allStores = useQuery({ queryKey: STORES_QUERY_KEY, queryFn: fetchMyStores });
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const stores: TeamStore[] = (allStores.data ?? [])
    .filter((store) => store.accountId === accountId)
    .map((store) => ({ id: store.id, name: store.name }));
  const roleList = roles.data?.roles ?? [];
  const settings = account?.permissions.find((row) => row.area === 'settings');
  const canEdit = hasAccess(settings, 'edit');
  const viewerIsOwner =
    members.data?.some((member) => member.isOwner && member.userId === session.data?.id) ?? false;

  if (members.error) {
    return <Alert variant="destructive" title={t(readTeamErrorKey(members.error))} role="alert" />;
  }
  if (!account || !members.data) {
    return <p className="text-muted-foreground">{t('common.loading')}</p>;
  }
  const pending = invitations.data ?? [];
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('admin.team.title')}</h1>
          <p className="text-body-default text-muted-foreground">{t('admin.team.subtitle')}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <Link to="/team/roles">
              <Icon name="shield" size={16} />
              {t('admin.team.roles')}
            </Link>
          </Button>
          {canEdit && (
            <Button
              icon="plus"
              onClick={() => {
                setDialog({ kind: 'invite' });
              }}
            >
              {t('admin.team.invite')}
            </Button>
          )}
        </div>
      </div>
      <Tabs defaultValue="members">
        <TabsList>
          <TabsTrigger value="members">
            {t('admin.team.tab.members')}
            <Badge variant="secondary" className="ms-2">
              {members.data.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="pending">
            {t('admin.team.tab.pending')}
            <Badge variant="secondary" className="ms-2">
              {pending.length}
            </Badge>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="members" className="pt-4">
          <MemberList
            members={members.data}
            stores={stores}
            roles={roleList}
            viewerId={session.data?.id}
            viewerIsOwner={viewerIsOwner}
            canEdit={canEdit}
            canExport={hasAccess(settings, 'export')}
            onOpen={setDialog}
          />
        </TabsContent>
        <TabsContent value="pending" className="pt-4">
          <InvitationList
            invitations={pending}
            stores={stores}
            roles={roleList}
            canEdit={canEdit}
            locale={locale}
          />
        </TabsContent>
      </Tabs>
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      >
        {dialog?.kind === 'invite' && (
          <InviteMemberDialog
            accountId={accountId}
            stores={stores}
            roles={roleList}
            onDone={() => {
              setDialog(null);
            }}
          />
        )}
        {dialog?.kind === 'access' && (
          <MemberAccessDialog
            accountId={accountId}
            member={dialog.member}
            stores={stores}
            roles={roleList}
            onDone={() => {
              setDialog(null);
            }}
          />
        )}
        {dialog?.kind === 'remove' && (
          <RemoveMemberDialog
            accountId={accountId}
            member={dialog.member}
            onDone={() => {
              setDialog(null);
            }}
          />
        )}
        {dialog?.kind === 'transfer' && (
          <TransferOwnershipDialog
            accountId={accountId}
            accountName={account.name}
            members={members.data}
            initialUserId={dialog.member?.userId}
            onDone={() => {
              setDialog(null);
            }}
          />
        )}
      </Dialog>
    </section>
  );
}

/** Props of `MemberList`. */
interface MemberListProps {
  readonly members: readonly TeamMember[];
  readonly stores: readonly TeamStore[];
  readonly roles: readonly AccountRole[];
  readonly viewerId: string | undefined;
  readonly viewerIsOwner: boolean;
  readonly canEdit: boolean;
  readonly canExport: boolean;
  readonly onOpen: (dialog: OpenDialog) => void;
}

/**
 * The members tab: search, store and role filters, export, the table and its pages.
 *
 * @param props - Members, stores, roles, the viewer's rights, and the dialog opener.
 * @returns The tab.
 */
function MemberList({
  members,
  stores,
  roles,
  viewerId,
  viewerIsOwner,
  canEdit,
  canExport,
  onOpen,
}: MemberListProps): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  const [search, setSearch] = useState('');
  const [storeId, setStoreId] = useState('all');
  const [roleId, setRoleId] = useState('all');
  const [page, setPage] = useState(0);
  const shown = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase(locale);
    return members.filter(
      (member) =>
        (!needle ||
          member.name.toLocaleLowerCase(locale).includes(needle) ||
          member.email.toLocaleLowerCase(locale).includes(needle)) &&
        (storeId === 'all' ||
          member.isOwner ||
          member.stores.some((store) => store.storeId === storeId)) &&
        (roleId === 'all' || member.stores.some((store) => store.roleId === roleId)),
    );
  }, [members, search, storeId, roleId, locale]);
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const visible = shown.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const describeStores = (member: TeamMember): string =>
    member.isOwner
      ? `${t('admin.team.allStores')} · ${t('admin.team.ownerRole')}`
      : member.stores
          .map(
            (store) =>
              `${store.storeName} · ${formatRoleName(t, { template: store.roleTemplate, name: store.roleName })}`,
          )
          .join(', ');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          className="w-64"
          placeholder={t('admin.team.search')}
          aria-label={t('admin.team.search')}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(0);
          }}
        />
        <div className="w-44">
          <Select
            value={storeId}
            onValueChange={(next) => {
              setStoreId(next);
              setPage(0);
            }}
          >
            <SelectTrigger aria-label={t('admin.team.filter.store')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('admin.team.filter.allStores')}</SelectItem>
              {stores.map((store) => (
                <SelectItem key={store.id} value={store.id}>
                  {store.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="w-44">
          <Select
            value={roleId}
            onValueChange={(next) => {
              setRoleId(next);
              setPage(0);
            }}
          >
            <SelectTrigger aria-label={t('admin.team.filter.role')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('admin.team.filter.allRoles')}</SelectItem>
              {roles.map((role) => (
                <SelectItem key={role.id} value={role.id}>
                  {formatRoleName(t, role)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <span className="flex-1" />
        {canExport && (
          <Button
            variant="outline"
            icon="dl"
            onClick={() => {
              downloadTextFile(
                'team.csv',
                buildTeamCsv(
                  shown,
                  [
                    t('admin.team.column.member'),
                    t('admin.team.email'),
                    t('admin.team.column.stores'),
                    t('admin.team.column.twoFactor'),
                    t('admin.team.column.lastActive'),
                  ],
                  describeStores,
                ),
              );
            }}
          >
            {t('admin.team.export')}
          </Button>
        )}
      </div>
      {visible.length === 0 ? (
        <EmptyState
          icon="users"
          title={t('admin.team.empty.title')}
          description={t('admin.team.empty.body')}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('admin.team.column.member')}</TableHead>
              <TableHead>{t('admin.team.column.stores')}</TableHead>
              <TableHead>{t('admin.team.column.twoFactor')}</TableHead>
              <TableHead>{t('admin.team.column.lastActive')}</TableHead>
              <TableHead>
                <span className="sr-only">{t('admin.team.actions', { name: '' })}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((member) => (
              <TableRow key={member.userId}>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <Avatar initials={readInitials(member.name)} />
                    <div className="flex flex-col">
                      <span className="text-body-default">{member.name}</span>
                      <span className="text-body-small text-muted-foreground">{member.email}</span>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {member.isOwner ? (
                      <Badge variant="outline">
                        {t('admin.team.allStores')} · {t('admin.team.ownerRole')}
                      </Badge>
                    ) : (
                      member.stores.map((store) => (
                        <Badge key={store.storeId} variant="outline">
                          {store.storeName} ·{' '}
                          {formatRoleName(t, {
                            template: store.roleTemplate,
                            name: store.roleName,
                          })}
                        </Badge>
                      ))
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  {member.twoFactorEnabled ? (
                    <Badge variant="success">{t('admin.team.twoFactor.on')}</Badge>
                  ) : member.twoFactorRequired ? (
                    <Badge variant="warning">{t('admin.team.twoFactor.pending')}</Badge>
                  ) : (
                    <Badge variant="outline">{t('admin.team.twoFactor.off')}</Badge>
                  )}
                </TableCell>
                <TableCell className="text-body-small text-muted-foreground">
                  {member.lastActiveAt
                    ? formatTeamDate(locale, member.lastActiveAt)
                    : t('admin.team.never')}
                </TableCell>
                <TableCell className="text-end">
                  {!member.isOwner && member.userId !== viewerId && (canEdit || viewerIsOwner) && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton
                          icon="more"
                          variant="ghost"
                          label={t('admin.team.actions', { name: member.name })}
                        />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {canEdit && (
                          <DropdownMenuItem
                            icon="pencil"
                            onSelect={() => {
                              onOpen({ kind: 'access', member });
                            }}
                          >
                            {t('admin.team.editAccess')}
                          </DropdownMenuItem>
                        )}
                        {viewerIsOwner && (
                          <DropdownMenuItem
                            icon="key"
                            onSelect={() => {
                              onOpen({ kind: 'transfer', member });
                            }}
                          >
                            {t('admin.team.transfer')}
                          </DropdownMenuItem>
                        )}
                        {canEdit && (
                          <DropdownMenuItem
                            icon="trash"
                            destructive
                            onSelect={() => {
                              onOpen({ kind: 'remove', member });
                            }}
                          >
                            {t('admin.team.remove')}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-body-small text-muted-foreground">
          {t('admin.team.count', { shown: visible.length, total: members.length })}
        </span>
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={current === 0}
            onClick={() => {
              setPage(current - 1);
            }}
          >
            {t('admin.team.previous')}
          </Button>
          <Button
            variant="outline"
            disabled={current >= pageCount - 1}
            onClick={() => {
              setPage(current + 1);
            }}
          >
            {t('admin.team.next')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Props of `InvitationList`. */
interface InvitationListProps {
  readonly invitations: readonly TeamInvitation[];
  readonly stores: readonly TeamStore[];
  readonly roles: readonly AccountRole[];
  readonly canEdit: boolean;
  readonly locale: SupportedLocale;
}

/**
 * The pending tab: each invitation with its stores and roles, its expiry, and resend or
 * cancel.
 *
 * @param props - Invitations, stores, roles, whether the viewer may change them, language.
 * @returns The tab.
 */
function InvitationList({
  invitations,
  stores,
  roles,
  canEdit,
  locale,
}: InvitationListProps): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['team'] });
  const resend = useMutation({
    mutationFn: resendTeamInvitation,
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.team.resent') });
      await refresh();
    },
    onError: (error) => {
      showToast({ variant: 'error', title: t(readTeamErrorKey(error)) });
    },
  });
  const revoke = useMutation({
    mutationFn: revokeTeamInvitation,
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.team.revoked') });
      await refresh();
    },
    onError: (error) => {
      showToast({ variant: 'error', title: t(readTeamErrorKey(error)) });
    },
  });
  if (invitations.length === 0) {
    return (
      <EmptyState
        icon="mail"
        title={t('admin.team.pendingEmpty.title')}
        description={t('admin.team.pendingEmpty.body')}
      />
    );
  }
  const storeNames = new Map(stores.map((store) => [store.id, store.name]));
  const roleNames = new Map(roles.map((role) => [role.id, formatRoleName(t, role)]));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('admin.team.column.email')}</TableHead>
          <TableHead>{t('admin.team.column.stores')}</TableHead>
          <TableHead>{t('admin.team.column.expires')}</TableHead>
          <TableHead>
            <span className="sr-only">{t('admin.team.actions', { name: '' })}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {invitations.map((invitation) => {
          const expired = new Date(invitation.expiresAt).getTime() <= Date.now();
          return (
            <TableRow key={invitation.id}>
              <TableCell>
                <div className="flex flex-col">
                  <span className="text-body-default">{invitation.email}</span>
                  {invitation.name && (
                    <span className="text-body-small text-muted-foreground">{invitation.name}</span>
                  )}
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  {invitation.stores.map((store) => (
                    <Badge key={store.storeId} variant="outline">
                      {storeNames.get(store.storeId) ?? '—'} · {roleNames.get(store.roleId) ?? '—'}
                    </Badge>
                  ))}
                </div>
              </TableCell>
              <TableCell className="text-body-small text-muted-foreground">
                {expired ? (
                  <Badge variant="warning">{t('admin.team.expired')}</Badge>
                ) : (
                  formatTeamDate(locale, invitation.expiresAt)
                )}
              </TableCell>
              <TableCell className="text-end">
                {canEdit && (
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="outline"
                      disabled={resend.isPending}
                      onClick={() => {
                        resend.mutate(invitation.id);
                      }}
                    >
                      {t('admin.team.resend')}
                    </Button>
                    <Button
                      variant="ghost"
                      className="text-destructive"
                      disabled={revoke.isPending}
                      onClick={() => {
                        revoke.mutate(invitation.id);
                      }}
                    >
                      {t('admin.team.revoke')}
                    </Button>
                  </div>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
