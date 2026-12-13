/**
 * The permission matrix (screens 85 and 10) and role names, shared by the roles editor and
 * the team screens.
 * @module admin
 */
import {
  ACCESS_LEVELS,
  PERMISSION_AREAS,
  hasAccess,
  type AccessLevel,
  type PermissionArea,
  type RoleTemplate,
} from '@zkzok/core/permissions/catalog';
import { useI18n } from '@zkzok/i18n/react';
import { Card, CardContent, CardHeader, Checkbox } from '@zkzok/ui';
import type { AdminCatalog } from './messages.ts';

/** One area's grant. */
export interface MatrixGrant {
  readonly level: AccessLevel;
  readonly export: boolean;
}

/** What `PermissionMatrix` shows and reports. */
export interface PermissionMatrixProps {
  readonly permissions: Readonly<Record<PermissionArea, MatrixGrant>>;
  /** Read-only (the owner, or a role previewed in an invitation). */
  readonly disabled: boolean;
  readonly onChange: (area: PermissionArea, grant: MatrixGrant) => void;
  /** Heading; "Permissions" by default. */
  readonly title?: string;
  /** Line under the heading; the editing hint by default. */
  readonly description?: string;
}

/**
 * The name to show for a role: templates in the admin's language, custom roles as named.
 *
 * @param t - The admin translator.
 * @param role - The role's template and stored name.
 * @returns The name.
 */
export function formatRoleName(
  t: ReturnType<typeof useI18n<AdminCatalog>>['t'],
  role: { readonly template: RoleTemplate | null; readonly name: string },
): string {
  return role.template ? t(`admin.roles.template.${role.template}`) : role.name;
}

/**
 * Turns the API's matrix rows into grants per area (missing areas read as none).
 *
 * @param rows - One row per area.
 * @returns The grants.
 */
export function readMatrixGrants(
  rows: readonly ({ readonly area: PermissionArea } & MatrixGrant)[],
): Record<PermissionArea, MatrixGrant> {
  return Object.fromEntries(
    PERMISSION_AREAS.map((area) => {
      const row = rows.find((candidate) => candidate.area === area);
      return [area, { level: row?.level ?? 'none', export: row?.export ?? false }];
    }),
  ) as Record<PermissionArea, MatrixGrant>;
}

/** What screen 10 says about shared warehouses: the reach and the warehouses it covers. */
export interface SharedWarehouseAccess {
  /** The most the chosen roles allow on warehouses. */
  readonly level: AccessLevel;
  /** Shared warehouses linked to the chosen stores (empty when unknown to the inviter). */
  readonly names: string[];
}

/**
 * Sums up what the chosen roles give on shared warehouses (screen 10, P2-11): the highest
 * `warehouses` level among them, and the shared, active warehouses linked to the chosen
 * stores. A summary only: the roles decide, and each store sees only its own stock there.
 *
 * @param chosen - The chosen stores, each with its role's permissions.
 * @param locations - The account's locations the inviter can see, with their stores.
 * @returns The level and the warehouses' names.
 * @see hasAccess - the level comparison.
 */
export function describeSharedWarehouseAccess(
  chosen: readonly {
    readonly storeId: string;
    readonly permissions: readonly ({ readonly area: PermissionArea } & MatrixGrant)[];
  }[],
  locations: readonly {
    readonly name: string;
    readonly shared: boolean;
    readonly archived: boolean;
    readonly stores: readonly { readonly storeId: string }[];
  }[],
): SharedWarehouseAccess {
  const grants = chosen.map((store) => readMatrixGrants(store.permissions).warehouses);
  const level = grants.some((grant) => hasAccess(grant, 'edit'))
    ? 'edit'
    : grants.some((grant) => hasAccess(grant, 'view'))
      ? 'view'
      : 'none';
  if (level === 'none') return { level, names: [] };
  const storeIds = new Set(chosen.map((store) => store.storeId));
  const names = locations
    .filter(
      (location) =>
        location.shared &&
        !location.archived &&
        location.stores.some((share) => storeIds.has(share.storeId)),
    )
    .map((location) => location.name);
  return { level, names };
}

/**
 * The matrix (screen 85): one row per area with none / view / edit (a radio group per row)
 * and export (a checkbox, only with view or edit).
 *
 * @param props - The grants, whether editing is allowed, the change handler, and headings.
 * @returns The card with the table.
 */
export function PermissionMatrix({
  permissions,
  disabled,
  onChange,
  title,
  description,
}: PermissionMatrixProps): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <Card>
      <CardHeader
        title={title ?? t('admin.roles.permissions')}
        description={description ?? t('admin.roles.permissionsHint')}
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
              const grant = permissions[area];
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
