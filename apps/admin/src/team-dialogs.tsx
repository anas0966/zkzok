/**
 * The team dialogs: invite a member (Figma 10), edit a member's store access, remove a
 * member, and transfer ownership (09b). The role preview is read-only: a member's access is
 * always exactly their role (custom changes go through "Create custom role", screen 85).
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { formatList } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Avatar,
  Button,
  Checkbox,
  DialogContent,
  FormField,
  Icon,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
  readInitials,
} from '@zkzok/ui';
import { useState } from 'react';
import { GraphqlRequestError } from './graphql-client.ts';
import type { AdminCatalog } from './messages.ts';
import { fetchLocationList } from './inventory-api.ts';
import {
  PermissionMatrix,
  describeSharedWarehouseAccess,
  formatRoleName,
  readMatrixGrants,
} from './permission-matrix.tsx';
import { buildInventoryQueryKey } from './stock-api.ts';
import type { AccountRole } from './roles-api.ts';
import {
  removeTeamMemberAccess,
  saveTeamMemberAccess,
  sendTeamInvitation,
  transferOwnership,
  type StoreRoleChoice,
  type TeamMember,
} from './team-api.ts';

/** How long an invitation may stay open (matches the API). */
const EXPIRY_DAYS = [1, 3, 7, 14] as const;

/** The role chosen per store; a store left out has no access. */
type StoreRoles = Readonly<Record<string, string>>;

/** A store of the account, as the pickers show it. */
export interface TeamStore {
  readonly id: string;
  readonly name: string;
}

/**
 * Builds the cache key prefix of an account's team (members and invitations).
 *
 * @param accountId - The account.
 * @returns The query key.
 */
export const createTeamQueryKey = (accountId: string) => ['team', accountId] as const;

/**
 * Maps a refused team request to the message the dialog shows.
 *
 * @param error - What the request threw.
 * @returns The message key.
 */
export function readTeamErrorKey(error: unknown): keyof AdminCatalog {
  const code = error instanceof GraphqlRequestError ? error.code : '';
  switch (code) {
    case 'ALREADY_MEMBER':
      return 'admin.team.error.alreadyMember';
    case 'GRANT_EXCEEDS_OWN':
      return 'admin.team.error.grantExceeds';
    case 'FORBIDDEN':
    case 'SELF':
      return 'admin.team.error.forbidden';
    case 'VALIDATION':
      return 'admin.team.error.validation';
    case 'EMAIL_FAILED':
      return 'admin.team.error.emailFailed';
    case 'CONFIRMATION_MISMATCH':
      return 'admin.team.error.confirmation';
    case 'TWO_FACTOR_REQUIRED':
      return 'admin.team.error.twoFactor';
    case 'OWNER_LOCKED':
      return 'admin.team.error.ownerLocked';
    default:
      return 'admin.team.error.unknown';
  }
}

/**
 * Picks the role a newly ticked store starts with: the least-reaching template (support),
 * never Admin by accident.
 *
 * @param roles - The account's roles.
 * @returns A role id, or `undefined` when there are no roles.
 */
function chooseDefaultRoleId(roles: readonly AccountRole[]): string | undefined {
  return (roles.find((role) => role.template === 'support') ?? roles.at(-1))?.id;
}

/** Props of `StoreAccessFields`. */
interface StoreAccessFieldsProps {
  readonly accountId: string;
  readonly stores: readonly TeamStore[];
  readonly roles: readonly AccountRole[];
  readonly value: StoreRoles;
  readonly onChange: (value: StoreRoles) => void;
}

/**
 * The store list of screen 10: a tick and a role per store, "same role in all selected
 * stores", and the read-only permissions of the role in the store last touched.
 *
 * @param props - Stores, roles, the chosen roles and the change handler.
 * @returns The fields.
 */
function StoreAccessFields({
  accountId,
  stores,
  roles,
  value,
  onChange,
}: StoreAccessFieldsProps): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  // Names only: an inviter without warehouse access still sees the level (P2-11).
  const locations = useQuery({
    queryKey: buildInventoryQueryKey(accountId, 'locations'),
    queryFn: () => fetchLocationList(accountId),
    retry: false,
  });
  const warehouses = describeSharedWarehouseAccess(
    Object.entries(value).map(([storeId, roleId]) => ({
      storeId,
      permissions: roles.find((role) => role.id === roleId)?.permissions ?? [],
    })),
    locations.data ?? [],
  );
  const [sameRole, setSameRole] = useState(false);
  const [focusedId, setFocusedId] = useState<string | undefined>(
    () => Object.keys(value)[0] ?? stores[0]?.id,
  );
  const setStoreRole = (storeId: string, roleId: string | null) => {
    setFocusedId(storeId);
    const next: Record<string, string> = Object.fromEntries(
      Object.entries(value).filter(([id]) => id !== storeId),
    );
    if (roleId === null) {
      // Left out: no access there.
    } else if (sameRole) {
      for (const id of [...Object.keys(next), storeId]) next[id] = roleId;
    } else {
      next[storeId] = roleId;
    }
    onChange(next);
  };
  const focusedStore = stores.find((store) => store.id === focusedId);
  const focusedRole = roles.find((role) => role.id === (focusedId ? value[focusedId] : undefined));
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-label-default">{t('admin.team.storeAccess')}</legend>
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {stores.map((store) => {
            const roleId = value[store.id];
            return (
              <li key={store.id} className="flex items-center gap-3 px-3 py-2">
                <Checkbox
                  checked={roleId !== undefined}
                  aria-label={t('admin.team.storeToggle', { store: store.name })}
                  onCheckedChange={(checked) => {
                    setStoreRole(
                      store.id,
                      checked === true ? (chooseDefaultRoleId(roles) ?? null) : null,
                    );
                  }}
                />
                <Avatar initials={readInitials(store.name)} size="sm" />
                <span className="flex-1 text-body-default">{store.name}</span>
                <div className="w-48">
                  <Select
                    value={roleId ?? 'none'}
                    onValueChange={(next) => {
                      setStoreRole(store.id, next === 'none' ? null : next);
                    }}
                  >
                    <SelectTrigger aria-label={t('admin.team.roleFor', { store: store.name })}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('admin.team.noAccess')}</SelectItem>
                      {roles.map((role) => (
                        <SelectItem key={role.id} value={role.id}>
                          {formatRoleName(t, role)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-body-default">
          <Checkbox
            checked={sameRole}
            onCheckedChange={(checked) => {
              setSameRole(checked === true);
            }}
          />
          {t('admin.team.sameRole')}
        </label>
        <p className="flex items-start gap-2 text-body-default">
          <span
            aria-hidden="true"
            className={
              warehouses.level === 'none'
                ? 'mt-0.5 flex size-4 items-center justify-center rounded-sm border border-border'
                : 'mt-0.5 flex size-4 items-center justify-center rounded-sm bg-primary text-primary-foreground'
            }
          >
            {warehouses.level !== 'none' && <Icon name="check" size={12} />}
          </span>
          <span className="flex flex-col">
            <span>
              {warehouses.level === 'none'
                ? t('admin.team.warehouses.none')
                : t('admin.team.warehouses.title')}
            </span>
            {warehouses.level !== 'none' && (
              <span className="text-body-small text-muted-foreground">
                {warehouses.names.length > 0
                  ? t('admin.team.warehouses.summary', {
                      names: formatList(locale, warehouses.names),
                      level: warehouses.level,
                    })
                  : t('admin.team.warehouses.levelOnly', { level: warehouses.level })}
              </span>
            )}
          </span>
        </p>
        <Link
          to="/team/roles/$roleId"
          params={{ roleId: 'new' }}
          className="text-label-default text-primary underline-offset-4 hover:underline"
        >
          {t('admin.team.createRole')}
        </Link>
      </div>
      {focusedStore && focusedRole && (
        <PermissionMatrix
          permissions={readMatrixGrants(focusedRole.permissions)}
          disabled
          onChange={() => undefined}
          title={t('admin.team.preview', {
            role: formatRoleName(t, focusedRole),
            store: focusedStore.name,
          })}
          description={t('admin.team.previewHint')}
        />
      )}
    </div>
  );
}

/**
 * Turns the chosen roles into what the API takes.
 *
 * @param value - Role per store.
 * @returns Store and role pairs.
 */
function listStoreRoles(value: StoreRoles): StoreRoleChoice[] {
  return Object.entries(value).map(([storeId, roleId]) => ({ storeId, roleId }));
}

/** Props of `InviteMemberDialog`. */
interface InviteMemberDialogProps {
  readonly accountId: string;
  readonly stores: readonly TeamStore[];
  readonly roles: readonly AccountRole[];
  /** Called once the invitation went out (the dialog then closes). */
  readonly onDone: () => void;
}

/**
 * Screen 10: invite someone with a role per store, the two-factor condition and an expiry.
 * Render inside a `Dialog`.
 *
 * @param props - Account, its stores and roles, and what to do when sent.
 * @returns The dialog's content.
 * @see sendTeamInvitation - "Send invite".
 */
export function InviteMemberDialog({
  accountId,
  stores,
  roles,
  onDone,
}: InviteMemberDialogProps): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [storeRoles, setStoreRoles] = useState<StoreRoles>({});
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [expiresInDays, setExpiresInDays] = useState<number>(7);
  const [tried, setTried] = useState(false);
  const send = useMutation({
    mutationFn: () =>
      sendTeamInvitation(accountId, {
        email: email.trim(),
        name: name.trim() || null,
        stores: listStoreRoles(storeRoles),
        twoFactorRequired,
        expiresInDays,
      }),
    onSuccess: async (invitation) => {
      showToast({ variant: 'success', title: t('admin.team.sent', { email: invitation.email }) });
      await queryClient.invalidateQueries({ queryKey: createTeamQueryKey(accountId) });
      onDone();
    },
  });
  const noStore = Object.keys(storeRoles).length === 0;
  const formId = 'invite-member-form';
  return (
    <DialogContent
      className="w-190"
      title={t('admin.team.inviteTitle')}
      description={t('admin.team.inviteDescription')}
      closeLabel={t('common.close')}
      footer={
        <div className="flex w-full flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-body-default">
            <Checkbox
              checked={twoFactorRequired}
              onCheckedChange={(checked) => {
                setTwoFactorRequired(checked === true);
              }}
            />
            {t('admin.team.requireTwoFactor')}
          </label>
          <div className="w-48">
            <Select
              value={String(expiresInDays)}
              onValueChange={(next) => {
                setExpiresInDays(Number(next));
              }}
            >
              <SelectTrigger aria-label={t('admin.team.expiry')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPIRY_DAYS.map((days) => (
                  <SelectItem key={days} value={String(days)}>
                    {t('admin.team.expiryDays', { days })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <span className="flex-1" />
          <Button variant="outline" type="button" onClick={onDone}>
            {t('admin.team.cancel')}
          </Button>
          <Button type="submit" form={formId} icon="send" disabled={send.isPending}>
            {t('admin.team.send')}
          </Button>
        </div>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto"
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (noStore || !email.trim()) return;
          send.mutate();
        }}
      >
        {send.error && (
          <Alert variant="destructive" title={t(readTeamErrorKey(send.error))} role="alert" />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label={t('admin.team.email')}
            {...(tried && !email.trim() ? { error: t('validation.required') } : {})}
          >
            <Input
              type="email"
              dir="ltr"
              autoComplete="off"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
            />
          </FormField>
          <FormField label={t('admin.team.name')}>
            <Input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </FormField>
        </div>
        <StoreAccessFields
          accountId={accountId}
          stores={stores}
          roles={roles}
          value={storeRoles}
          onChange={setStoreRoles}
        />
        {tried && noStore && (
          <p className="text-body-small text-destructive" role="alert">
            {t('admin.team.chooseStore')}
          </p>
        )}
      </form>
    </DialogContent>
  );
}

/** Props of the dialogs about one member. */
interface MemberDialogProps {
  readonly accountId: string;
  readonly member: TeamMember;
  /** Called once done or cancelled (the dialog then closes). */
  readonly onDone: () => void;
}

/**
 * "Edit access": the member's role in each store the person manages.
 *
 * @param props - Account, member, the account's stores and roles, and what to do when done.
 * @returns The dialog's content.
 * @see saveTeamMemberAccess - "Save access".
 */
export function MemberAccessDialog({
  accountId,
  member,
  stores,
  roles,
  onDone,
}: MemberDialogProps & {
  readonly stores: readonly TeamStore[];
  readonly roles: readonly AccountRole[];
}): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [storeRoles, setStoreRoles] = useState<StoreRoles>(() =>
    Object.fromEntries(member.stores.map((store) => [store.storeId, store.roleId])),
  );
  const save = useMutation({
    mutationFn: () => saveTeamMemberAccess(accountId, member.userId, listStoreRoles(storeRoles)),
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.team.accessSaved') });
      await queryClient.invalidateQueries({ queryKey: createTeamQueryKey(accountId) });
      onDone();
    },
  });
  return (
    <DialogContent
      className="w-190"
      title={t('admin.team.accessTitle', { name: member.name })}
      description={t('admin.team.accessDescription', { name: member.name })}
      closeLabel={t('common.close')}
      footer={
        <>
          <Button variant="outline" onClick={onDone}>
            {t('admin.team.cancel')}
          </Button>
          <Button
            disabled={save.isPending}
            onClick={() => {
              save.mutate();
            }}
          >
            {t('admin.team.saveAccess')}
          </Button>
        </>
      }
    >
      <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
        {save.error && (
          <Alert variant="destructive" title={t(readTeamErrorKey(save.error))} role="alert" />
        )}
        <StoreAccessFields
          accountId={accountId}
          stores={stores}
          roles={roles}
          value={storeRoles}
          onChange={setStoreRoles}
        />
      </div>
    </DialogContent>
  );
}

/**
 * "Remove from team": confirms, then removes the member at once.
 *
 * @param props - Account, member and what to do when done.
 * @returns The dialog's content.
 * @see removeTeamMemberAccess - the request.
 */
export function RemoveMemberDialog({
  accountId,
  member,
  onDone,
}: MemberDialogProps): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => removeTeamMemberAccess(accountId, member.userId),
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.team.removed', { name: member.name }) });
      await queryClient.invalidateQueries({ queryKey: createTeamQueryKey(accountId) });
      onDone();
    },
  });
  return (
    <DialogContent
      title={t('admin.team.removeTitle', { name: member.name })}
      description={t('admin.team.removeDescription')}
      closeLabel={t('common.close')}
      footer={
        <>
          <Button variant="outline" onClick={onDone}>
            {t('admin.team.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate();
            }}
          >
            {t('admin.team.remove')}
          </Button>
        </>
      }
    >
      {remove.error && (
        <Alert variant="destructive" title={t(readTeamErrorKey(remove.error))} role="alert" />
      )}
    </DialogContent>
  );
}

/** Props of `TransferOwnershipDialog`. */
interface TransferOwnershipDialogProps {
  readonly accountId: string;
  readonly accountName: string;
  /** Every member; only those with two-factor on can be chosen. */
  readonly members: readonly TeamMember[];
  /** Preselected member (from their row's menu). */
  readonly initialUserId: string | undefined;
  readonly onDone: () => void;
}

/**
 * Figma 09b: make another member the owner. Needs a member with two-factor on, and the
 * account's name typed exactly.
 *
 * @param props - Account, members, the preselected one, and what to do when done.
 * @returns The dialog's content.
 * @see transferOwnership - the request.
 */
export function TransferOwnershipDialog({
  accountId,
  accountName,
  members,
  initialUserId,
  onDone,
}: TransferOwnershipDialogProps): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const eligible = members.filter((member) => !member.isOwner && member.twoFactorEnabled);
  const [ownerId, setOwnerId] = useState(
    () => eligible.find((member) => member.userId === initialUserId)?.userId ?? '',
  );
  const [confirmation, setConfirmation] = useState('');
  const chosen = eligible.find((member) => member.userId === ownerId);
  const transfer = useMutation({
    mutationFn: () => transferOwnership(accountId, ownerId, confirmation),
    onSuccess: async () => {
      showToast({
        variant: 'success',
        title: t('admin.team.transferred', { name: chosen?.name ?? '' }),
      });
      await queryClient.invalidateQueries();
      onDone();
    },
  });
  return (
    <DialogContent
      className="w-140"
      title={t('admin.team.transferTitle')}
      description={t('admin.team.transferDescription', { account: accountName })}
      closeLabel={t('common.close')}
      footer={
        <>
          <Button variant="outline" onClick={onDone}>
            {t('admin.team.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={!chosen || confirmation.trim() !== accountName.trim() || transfer.isPending}
            onClick={() => {
              transfer.mutate();
            }}
          >
            {t('admin.team.transferAction')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {transfer.error && (
          <Alert variant="destructive" title={t(readTeamErrorKey(transfer.error))} role="alert" />
        )}
        <FormField label={t('admin.team.newOwner')} helper={t('admin.team.newOwnerHint')}>
          <Select value={ownerId} onValueChange={setOwnerId} disabled={eligible.length === 0}>
            <SelectTrigger>
              <SelectValue
                placeholder={t(
                  eligible.length === 0 ? 'admin.team.noEligible' : 'admin.team.chooseOwner',
                )}
              />
            </SelectTrigger>
            <SelectContent>
              {eligible.map((member) => (
                <SelectItem key={member.userId} value={member.userId}>
                  {`${member.name} · ${member.email}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        {chosen && (
          <ul className="flex list-disc flex-col gap-1 rounded-lg bg-muted px-8 py-3 text-body-small text-muted-foreground">
            <li>{t('admin.team.transferBecomesOwner', { name: chosen.name })}</li>
            <li>{t('admin.team.transferYouAdmin')}</li>
            <li>{t('admin.team.transferBack')}</li>
          </ul>
        )}
        <FormField label={t('admin.team.confirmName', { account: accountName })}>
          <Input
            autoComplete="off"
            value={confirmation}
            onChange={(event) => {
              setConfirmation(event.target.value);
            }}
          />
        </FormField>
      </div>
    </DialogContent>
  );
}
