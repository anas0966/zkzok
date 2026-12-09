/**
 * Roles & permissions (Figma 85): the account's roles with member counts, and an editor for
 * the selected one: ten areas × none / view / edit, an export right per area, and extra
 * limits. The owner is shown read-only. "Generate from description" (AI) arrives in phase 7.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  ACCESS_LEVELS,
  DEFAULT_REFUND_APPROVAL_THRESHOLD_USD,
  OWNER_PERMISSIONS,
  PERMISSION_AREAS,
  type AccessLevel,
  type PermissionArea,
} from '@zkzok/core/permissions/catalog';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTrigger,
  FormField,
  Icon,
  Input,
  Switch,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { GraphqlRequestError } from './graphql-client.ts';
import type { AdminCatalog } from './messages.ts';
import {
  createAccountRole,
  deleteAccountRole,
  fetchAccountRoles,
  fetchMyAccounts,
  updateAccountRole,
  type AccountRole,
  type AreaPermission,
  type RoleDraft,
} from './roles-api.ts';

/**
 * Builds the cache key of an account's roles.
 *
 * @param accountId - The account whose roles are cached.
 * @returns The query key.
 */
const createRolesQueryKey = (accountId: string) => ['roles', accountId] as const;

/** The editable copy of a role. */
interface RoleForm {
  readonly name: string;
  readonly permissions: Readonly<Record<PermissionArea, { level: AccessLevel; export: boolean }>>;
  readonly hideCustomerContact: boolean;
  readonly refundLimitOn: boolean;
  readonly refundLimit: string;
}

/**
 * Builds the form for a role (or an empty new role).
 *
 * @param role - The role, or `null` for a new one.
 * @returns The form values.
 */
function createRoleForm(role: AccountRole | null): RoleForm {
  const byArea = new Map(role?.permissions.map((row) => [row.area, row]));
  return {
    name: role?.template ? '' : (role?.name ?? ''),
    permissions: Object.fromEntries(
      PERMISSION_AREAS.map((area) => [
        area,
        { level: byArea.get(area)?.level ?? 'none', export: byArea.get(area)?.export ?? false },
      ]),
    ) as RoleForm['permissions'],
    hideCustomerContact: role?.limits.hideCustomerContact ?? false,
    refundLimitOn: role?.limits.refundApprovalThresholdUsd != null,
    refundLimit: String(
      role?.limits.refundApprovalThresholdUsd ?? DEFAULT_REFUND_APPROVAL_THRESHOLD_USD,
    ),
  };
}

/**
 * Turns the form into what the API saves (template roles keep their stored name).
 *
 * @param form - The form values.
 * @param role - The role being edited, if any.
 * @returns The draft.
 */
function convertRoleForm(form: RoleForm, role: AccountRole | null): RoleDraft {
  const permissions: AreaPermission[] = PERMISSION_AREAS.map((area) => ({
    area,
    level: form.permissions[area].level,
    export: form.permissions[area].level !== 'none' && form.permissions[area].export,
  }));
  return {
    name: role?.template ? role.name : form.name.trim(),
    permissions,
    limits: {
      hideCustomerContact: form.hideCustomerContact,
      refundApprovalThresholdUsd: form.refundLimitOn ? Number(form.refundLimit) : null,
    },
  };
}

/**
 * Maps a failed roles request to its message.
 *
 * @param error - What the request threw.
 * @returns The message key.
 */
function readRolesErrorKey(error: unknown): keyof AdminCatalog {
  const code = error instanceof GraphqlRequestError ? error.code : '';
  switch (code) {
    case 'NAME_TAKEN':
      return 'admin.roles.error.nameTaken';
    case 'GRANT_EXCEEDS_OWN':
      return 'admin.roles.error.grantExceeds';
    case 'ROLE_IN_USE':
      return 'admin.roles.error.inUse';
    case 'FORBIDDEN':
      return 'admin.roles.error.forbidden';
    case 'VALIDATION':
      return 'admin.roles.error.validation';
    default:
      return 'admin.roles.error.unknown';
  }
}

/**
 * The display name of a role: translated for templates, as typed for custom roles.
 *
 * @param t - The translator.
 * @param role - The role.
 * @returns The name.
 */
function formatRoleName(
  t: ReturnType<typeof useI18n<AdminCatalog>>['t'],
  role: AccountRole,
): string {
  return role.template ? t(`admin.roles.template.${role.template}`) : role.name;
}

/**
 * Reads the `$roleId` path parameter (`new` for a new role, absent for the owner).
 *
 * @returns The parameter.
 */
function useRoleIdParam(): string | undefined {
  const params: { roleId?: unknown } = useParams({ strict: false });
  return typeof params.roleId === 'string' ? params.roleId : undefined;
}

/**
 * Screen 85: the roles list and the selected role's editor.
 *
 * @returns The page.
 */
export function RolesPage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const roleId = useRoleIdParam();
  const accounts = useQuery({ queryKey: ['my-accounts'], queryFn: fetchMyAccounts });
  const accountId = accounts.data?.[0]?.id;
  const overview = useQuery({
    queryKey: createRolesQueryKey(accountId ?? 'none'),
    queryFn: () => fetchAccountRoles(accountId ?? ''),
    enabled: accountId !== undefined,
  });
  if (overview.error) {
    return (
      <Alert variant="destructive" title={t(readRolesErrorKey(overview.error))} role="alert" />
    );
  }
  if (!overview.data || !accountId)
    return <p className="text-muted-foreground">{t('common.loading')}</p>;
  const { roles, ownerCount } = overview.data;
  const selected = roles.find((role) => role.id === roleId) ?? null;
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-heading-h3">{t('admin.roles.title')}</h1>
      <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
        <nav aria-label={t('admin.roles.list')} className="flex flex-col gap-1">
          <span className="px-2 text-label-default text-muted-foreground">
            {t('admin.roles.list')}
          </span>
          <Link
            to="/team/roles"
            aria-current={roleId === undefined ? 'page' : undefined}
            className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-body-default hover:bg-accent aria-[current=page]:bg-accent"
          >
            <span className="flex items-center gap-2">
              <Icon name="shield" size={14} />
              {t('admin.roles.owner')}
            </span>
            <span className="text-body-small text-muted-foreground">{ownerCount}</span>
          </Link>
          {roles.map((role) => (
            <Link
              key={role.id}
              to="/team/roles/$roleId"
              params={{ roleId: role.id }}
              aria-current={role.id === roleId ? 'page' : undefined}
              className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-body-default hover:bg-accent aria-[current=page]:bg-accent"
            >
              <span className="flex items-center gap-2">
                <Icon name="shield" size={14} />
                {role.template
                  ? formatRoleName(t, role)
                  : t('admin.roles.custom', { name: role.name })}
              </span>
              <span className="text-body-small text-muted-foreground">{role.memberCount}</span>
            </Link>
          ))}
          <Button variant="outline" icon="plus" className="mt-2 self-start" asChild>
            <Link to="/team/roles/$roleId" params={{ roleId: 'new' }}>
              {t('admin.roles.newRole')}
            </Link>
          </Button>
        </nav>
        {roleId === undefined ? (
          <OwnerRoleView ownerCount={ownerCount} />
        ) : (
          <RoleEditor key={roleId} accountId={accountId} role={selected} isNew={roleId === 'new'} />
        )}
      </div>
    </section>
  );
}

/**
 * The owner, read-only: every area at edit with export.
 *
 * @param props - How many owners the account has.
 * @returns The view.
 */
function OwnerRoleView({ ownerCount }: { readonly ownerCount: number }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const form = createRoleForm({
    id: 'owner',
    name: '',
    template: null,
    memberCount: ownerCount,
    permissions: PERMISSION_AREAS.map((area) => ({ area, ...OWNER_PERMISSIONS[area] })),
    limits: { hideCustomerContact: false, refundApprovalThresholdUsd: null },
  });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-heading-h4">{t('admin.roles.owner')}</h2>
        <p className="text-body-small text-muted-foreground">
          {t('admin.roles.subtitle.owner', { count: ownerCount })}
        </p>
      </div>
      <Alert variant="info" title={t('admin.roles.ownerNote')} />
      <PermissionMatrix form={form} disabled onChange={() => undefined} />
    </div>
  );
}

/**
 * The matrix (screen 85): one row per area with none / view / edit (a radio group per row)
 * and export (a checkbox, only with view or edit).
 *
 * @param props - The values, whether editing is allowed, and the change handler.
 * @returns The card with the table.
 */
function PermissionMatrix({
  form,
  disabled,
  onChange,
}: {
  readonly form: RoleForm;
  readonly disabled: boolean;
  readonly onChange: (area: PermissionArea, grant: { level: AccessLevel; export: boolean }) => void;
}): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <Card>
      <CardHeader
        title={t('admin.roles.permissions')}
        description={t('admin.roles.permissionsHint')}
      />
      <CardContent>
        <table className="w-full text-body-default">
          <thead>
            <tr className="border-b border-border text-body-small text-muted-foreground">
              <th scope="col" className="py-2 text-start font-normal">
                {t('admin.roles.column.area')}
              </th>
              {ACCESS_LEVELS.map((level) => (
                <th key={level} scope="col" className="w-16 py-2 text-center font-normal">
                  {t(`admin.roles.column.${level}`)}
                </th>
              ))}
              <th scope="col" className="w-16 py-2 text-center font-normal">
                {t('admin.roles.column.export')}
              </th>
            </tr>
          </thead>
          <tbody>
            {PERMISSION_AREAS.map((area) => {
              const grant = form.permissions[area];
              const areaName = t(`admin.roles.area.${area}`);
              return (
                <tr key={area} className="border-b border-border last:border-0">
                  <th scope="row" className="py-2 text-start font-normal">
                    {areaName}
                  </th>
                  {ACCESS_LEVELS.map((level) => (
                    <td key={level} className="py-2 text-center">
                      <input
                        type="radio"
                        name={`level-${area}`}
                        value={level}
                        checked={grant.level === level}
                        disabled={disabled}
                        aria-label={t('admin.roles.cellLabel', {
                          area: areaName,
                          level: t(`admin.roles.column.${level}`),
                        })}
                        className="size-4 accent-primary"
                        onChange={() => {
                          onChange(area, {
                            level,
                            export: level === 'none' ? false : grant.export,
                          });
                        }}
                      />
                    </td>
                  ))}
                  <td className="py-2 text-center">
                    <span className="inline-flex justify-center">
                      <Checkbox
                        checked={grant.export && grant.level !== 'none'}
                        disabled={disabled || grant.level === 'none'}
                        aria-label={t('admin.roles.cellLabel', {
                          area: areaName,
                          level: t('admin.roles.column.export'),
                        })}
                        onCheckedChange={(checked) => {
                          onChange(area, { level: grant.level, export: checked === true });
                        }}
                      />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

/**
 * Edits one role, or a new one: name (custom roles), the matrix, extra limits, and save,
 * duplicate and delete.
 *
 * @param props - The account, the role (`null` for a new role) and whether it is new.
 * @returns The editor.
 * @see updateAccountRole - "Save role".
 */
function RoleEditor({
  accountId,
  role,
  isNew,
}: {
  readonly accountId: string;
  readonly role: AccountRole | null;
  readonly isNew: boolean;
}): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [form, setForm] = useState<RoleForm>(() => createRoleForm(isNew ? null : role));
  const refresh = () => queryClient.invalidateQueries({ queryKey: createRolesQueryKey(accountId) });
  const save = useMutation({
    mutationFn: () =>
      isNew || !role
        ? createAccountRole(accountId, convertRoleForm(form, null))
        : updateAccountRole(role.id, convertRoleForm(form, role)),
    onSuccess: async (saved) => {
      showToast({ variant: 'success', title: t('admin.roles.saved') });
      await refresh();
      if (isNew) await navigate({ to: '/team/roles/$roleId', params: { roleId: saved.id } });
    },
  });
  const duplicate = useMutation({
    mutationFn: () =>
      createAccountRole(accountId, {
        ...convertRoleForm(form, role),
        name: t('admin.roles.copyName', {
          name: role ? formatRoleName(t, role) : form.name,
        }).replaceAll(/[⁦-⁩]/g, ''),
      }),
    onSuccess: async (copy) => {
      await refresh();
      await navigate({ to: '/team/roles/$roleId', params: { roleId: copy.id } });
    },
  });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () => deleteAccountRole(role?.id ?? ''),
    // Close the dialog either way, so a refusal shows on the page.
    onSettled: () => {
      setConfirmOpen(false);
    },
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.roles.deleted') });
      await refresh();
      await navigate({ to: '/team/roles' });
    },
  });
  if (!isNew && !role) {
    return <Alert variant="destructive" title={t('admin.roles.error.unknown')} />;
  }
  const custom = isNew || role?.template === null;
  const title = isNew ? t('admin.roles.newRole') : role ? formatRoleName(t, role) : '';
  const subtitle = isNew
    ? t('admin.roles.subtitle.new')
    : t(custom ? 'admin.roles.subtitle.custom' : 'admin.roles.subtitle.template', {
        count: role?.memberCount ?? 0,
      });
  const error = save.error ?? duplicate.error ?? remove.error;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-heading-h4">{title}</h2>
          <p className="text-body-small text-muted-foreground">{subtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!isNew && (
            <Button
              type="button"
              variant="outline"
              icon="copy"
              disabled={duplicate.isPending}
              onClick={() => {
                duplicate.mutate();
              }}
            >
              {t('admin.roles.duplicate')}
            </Button>
          )}
          <Button type="submit" disabled={save.isPending || (custom && !form.name.trim())}>
            {t('admin.roles.save')}
          </Button>
        </div>
      </div>
      {error ? (
        <Alert variant="destructive" title={t(readRolesErrorKey(error))} role="alert" />
      ) : null}
      {custom && (
        <FormField label={t('admin.roles.name')} className="max-w-sm">
          <Input
            value={form.name}
            required
            maxLength={40}
            onChange={(event) => {
              setForm({ ...form, name: event.target.value });
            }}
          />
        </FormField>
      )}
      <PermissionMatrix
        form={form}
        disabled={false}
        onChange={(area, grant) => {
          setForm({ ...form, permissions: { ...form.permissions, [area]: grant } });
        }}
      />
      <Card>
        <CardHeader title={t('admin.roles.limits')} />
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col">
              <span className="text-body-default">{t('admin.roles.limits.hideContact')}</span>
              <span className="text-body-small text-muted-foreground">
                {t('admin.roles.limits.hideContactHint')}
              </span>
            </div>
            <Switch
              aria-label={t('admin.roles.limits.hideContact')}
              checked={form.hideCustomerContact}
              onCheckedChange={(checked) => {
                setForm({ ...form, hideCustomerContact: checked });
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-col">
              <span className="text-body-default">{t('admin.roles.limits.refunds')}</span>
              <span className="text-body-small text-muted-foreground">
                {t('admin.roles.limits.refundsHint')}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {form.refundLimitOn && (
                <FormField label={t('admin.roles.limits.refundsAmount')} className="w-32">
                  <Input
                    type="number"
                    min={1}
                    dir="ltr"
                    value={form.refundLimit}
                    onChange={(event) => {
                      setForm({ ...form, refundLimit: event.target.value });
                    }}
                  />
                </FormField>
              )}
              <Switch
                aria-label={t('admin.roles.limits.refunds')}
                checked={form.refundLimitOn}
                onCheckedChange={(checked) => {
                  setForm({ ...form, refundLimitOn: checked });
                }}
              />
            </div>
          </div>
        </CardContent>
      </Card>
      {role?.template === null && (
        <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <DialogTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              icon="trash"
              className="self-start text-destructive"
            >
              {t('admin.roles.delete')}
            </Button>
          </DialogTrigger>
          <DialogContent
            title={t('admin.roles.deleteTitle')}
            description={t('admin.roles.deleteDescription')}
            closeLabel={t('common.close')}
            footer={
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => {
                  remove.mutate();
                }}
              >
                {t('admin.roles.delete')}
              </Button>
            }
          />
        </Dialog>
      )}
    </form>
  );
}
