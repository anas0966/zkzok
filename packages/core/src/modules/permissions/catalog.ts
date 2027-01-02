/**
 * The permission catalog (screen 85): eleven areas (the online store since P3-10), each with a level (none, view, edit) and an
 * independent export right; role templates; extra limits; and the pure comparisons the
 * server and the admin share. Dependency-free, so the browser shows exactly what is enforced.
 * @module permissions
 */

/** Areas of a store a role can open (screen 85 rows). */
export const PERMISSION_AREAS = [
  'orders',
  'refunds',
  'products',
  'customers',
  'marketing',
  'onlineStore',
  'analytics',
  'payouts',
  'warehouses',
  'settings',
  'ai',
] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number];

/** How far a role reaches into an area, from nothing to changing it. */
export const ACCESS_LEVELS = ['none', 'view', 'edit'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** What a field needs: a level, or `export` (which also needs at least view). */
export type RequiredAccess = 'view' | 'edit' | 'export';

/** A role's grant on one area. */
export interface AreaGrant {
  readonly level: AccessLevel;
  /** Export data from the area; only meaningful with view or edit. */
  readonly export: boolean;
}

/** A role's grants on every area. */
export type PermissionSet = Readonly<Record<PermissionArea, AreaGrant>>;

/** Extra limits on top of the grants (screen 85 "Extra limits"). */
export interface RoleLimits {
  /** Show customers' phone and email masked. */
  readonly hideCustomerContact: boolean;
  /** Refunds above this amount (USD) need a manager to approve; `null` for no limit. */
  readonly refundApprovalThresholdUsd: number | null;
}

/** Limits that restrict nothing (owner, admin). */
export const NO_LIMITS: RoleLimits = {
  hideCustomerContact: false,
  refundApprovalThresholdUsd: null,
};

/** Refund amount, in USD, above which approval is needed when the limit is on (Figma default). */
export const DEFAULT_REFUND_APPROVAL_THRESHOLD_USD = 200;

/**
 * Builds a permission set from a compact description: unspecified areas are `none`.
 *
 * @param grants - Levels per area, with `+export` for the export right (e.g. `'view+export'`).
 * @returns The complete set.
 */
function buildPermissionSet(
  grants: Partial<Record<PermissionArea, AccessLevel | `${Exclude<AccessLevel, 'none'>}+export`>>,
): PermissionSet {
  return Object.fromEntries(
    PERMISSION_AREAS.map((area) => {
      const grant = grants[area] ?? 'none';
      const [level, extra] = grant.split('+') as [AccessLevel, string | undefined];
      return [area, { level, export: extra === 'export' }];
    }),
  ) as PermissionSet;
}

/** Everything, with export: the owner's permissions, and the ceiling for every role. */
export const OWNER_PERMISSIONS: PermissionSet = buildPermissionSet(
  Object.fromEntries(PERMISSION_AREAS.map((area) => [area, 'edit+export'])),
);

/** Templates every account starts with (screen 85 list); editable per account. */
export const ROLE_TEMPLATES = {
  admin: { permissions: OWNER_PERMISSIONS, limits: NO_LIMITS },
  manager: {
    permissions: buildPermissionSet({
      orders: 'edit+export',
      refunds: 'edit',
      products: 'edit+export',
      customers: 'edit+export',
      marketing: 'edit',
      onlineStore: 'view',
      analytics: 'view+export',
      payouts: 'view',
      warehouses: 'edit',
      settings: 'view',
      ai: 'edit',
    }),
    limits: NO_LIMITS,
  },
  accountant: {
    permissions: buildPermissionSet({
      orders: 'view+export',
      customers: 'view',
      analytics: 'edit+export',
      payouts: 'edit+export',
      warehouses: 'view',
      ai: 'view',
    }),
    limits: {
      hideCustomerContact: true,
      refundApprovalThresholdUsd: DEFAULT_REFUND_APPROVAL_THRESHOLD_USD,
    },
  },
  support: {
    permissions: buildPermissionSet({
      orders: 'view',
      refunds: 'edit',
      products: 'view',
      customers: 'edit',
      ai: 'view',
    }),
    limits: {
      hideCustomerContact: false,
      refundApprovalThresholdUsd: DEFAULT_REFUND_APPROVAL_THRESHOLD_USD,
    },
  },
  fulfillment: {
    permissions: buildPermissionSet({
      orders: 'edit',
      products: 'view',
      customers: 'view',
      warehouses: 'edit',
    }),
    limits: NO_LIMITS,
  },
} as const satisfies Record<string, { permissions: PermissionSet; limits: RoleLimits }>;
export type RoleTemplate = keyof typeof ROLE_TEMPLATES;

/** Templates in display order (after the owner). */
export const ROLE_TEMPLATE_KEYS = Object.keys(ROLE_TEMPLATES) as RoleTemplate[];

/** Order of levels, to compare them. */
const LEVEL_RANK: Readonly<Record<AccessLevel, number>> = { none: 0, view: 1, edit: 2 };

/**
 * Tells whether a grant allows what a field needs. Export needs the export right and at
 * least view.
 *
 * @param grant - The role's grant on the area.
 * @param required - What the field needs.
 * @returns True when allowed.
 */
export function hasAccess(grant: AreaGrant | undefined, required: RequiredAccess): boolean {
  if (!grant) return false;
  if (required === 'export') return grant.export && grant.level !== 'none';
  return LEVEL_RANK[grant.level] >= LEVEL_RANK[required];
}

/** One area, or several any of which is enough (P5-14: billing is read with settings or payouts). */
export type PermissionAreas = PermissionArea | readonly PermissionArea[];

/**
 * Tells whether a role reaches what a field needs in one of the given areas.
 *
 * @param permissions - The role's grants.
 * @param areas - The area, or the areas any of which is enough.
 * @param required - What the field needs.
 * @returns True when one area allows it.
 * @see hasAccess - each area.
 */
export function hasAreaAccess(
  permissions: PermissionSet,
  areas: PermissionAreas,
  required: RequiredAccess,
): boolean {
  return (typeof areas === 'string' ? [areas] : areas).some((area) =>
    hasAccess(permissions[area], required),
  );
}

/**
 * Normalises grants: export without at least view is dropped.
 *
 * @param permissions - Grants as given.
 * @returns The same grants, consistent.
 */
export function normalizePermissions(permissions: PermissionSet): PermissionSet {
  return Object.fromEntries(
    PERMISSION_AREAS.map((area) => {
      const grant = permissions[area];
      return [area, { level: grant.level, export: grant.export && grant.level !== 'none' }];
    }),
  ) as PermissionSet;
}

/**
 * Combines several roles' grants into the most each allows (a person's reach across stores).
 *
 * @param sets - Permission sets.
 * @returns The highest level and export right per area; all `none` for no sets.
 */
export function mergePermissions(sets: readonly PermissionSet[]): PermissionSet {
  return Object.fromEntries(
    PERMISSION_AREAS.map((area) => {
      let level: AccessLevel = 'none';
      let canExport = false;
      for (const set of sets) {
        if (LEVEL_RANK[set[area].level] > LEVEL_RANK[level]) level = set[area].level;
        canExport ||= set[area].export;
      }
      return [area, { level, export: canExport && level !== 'none' }];
    }),
  ) as PermissionSet;
}

/**
 * Lists the areas where a role would grant more than the person editing it holds ("a
 * member cannot grant what they do not have").
 *
 * @param actor - The editor's own permissions.
 * @param granted - The permissions being saved.
 * @returns The areas exceeding the editor's reach; empty when allowed.
 */
export function findGrantViolations(
  actor: PermissionSet,
  granted: PermissionSet,
): PermissionArea[] {
  return PERMISSION_AREAS.filter(
    (area) =>
      LEVEL_RANK[granted[area].level] > LEVEL_RANK[actor[area].level] ||
      (granted[area].export && !actor[area].export),
  );
}
