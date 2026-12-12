/**
 * Search parameters of the guest screens: one reader per screen, used by the router to
 * validate the URL and by the page to read it.
 * @module admin
 */

/** `/sign-in`: where to go afterwards, and whether a password was just changed. */
export interface SignInSearch {
  readonly redirect?: string;
  readonly reset?: 1;
}

/** `/verify-email`: the address being confirmed. */
export interface VerifyEmailSearch {
  readonly email?: string;
}

/** `/reset-password`: the token from the emailed link. */
export interface ResetPasswordSearch {
  readonly token?: string;
}

/**
 * Reads an optional, non-empty text parameter.
 *
 * @param value - The raw value.
 * @returns The text, or `undefined`.
 */
function readOptionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * Reads the sign-in parameters.
 *
 * @param search - Raw search parameters.
 * @returns Only the valid ones.
 */
export function readSignInSearch(search: Record<string, unknown>): SignInSearch {
  const redirect = readOptionalText(search['redirect']);
  return {
    ...(redirect ? { redirect } : {}),
    ...(search['reset'] === 1 || search['reset'] === '1' ? { reset: 1 as const } : {}),
  };
}

/**
 * Reads the code screen's parameters.
 *
 * @param search - Raw search parameters.
 * @returns Only the valid ones.
 */
export function readVerifyEmailSearch(search: Record<string, unknown>): VerifyEmailSearch {
  const email = readOptionalText(search['email']);
  return email ? { email } : {};
}

/**
 * Reads the new-password screen's parameters.
 *
 * @param search - Raw search parameters.
 * @returns Only the valid ones.
 */
export function readResetPasswordSearch(search: Record<string, unknown>): ResetPasswordSearch {
  const token = readOptionalText(search['token']);
  return token ? { token } : {};
}

/** Tabs of the products list (screen 15). */
export const PRODUCT_TABS = ['all', 'active', 'draft', 'archived'] as const;
export type ProductTab = (typeof PRODUCT_TABS)[number];

/** Rows per page the products list offers. */
export const PRODUCT_PAGE_SIZES = [10, 25, 50, 100] as const;

/** `/s/$storeId/products`: tab, search, filters, page and view, so a list can be shared. */
export interface ProductListSearch {
  readonly tab?: ProductTab;
  readonly q?: string;
  readonly vendor?: string;
  readonly type?: string;
  readonly page?: number;
  readonly size?: (typeof PRODUCT_PAGE_SIZES)[number];
  readonly view?: 'grid';
}

/**
 * Reads the products list parameters, keeping only valid ones (defaults are left out, so
 * the plain address is the default list).
 *
 * @param search - Raw search parameters.
 * @returns Only the valid ones.
 */
export function readProductListSearch(search: Record<string, unknown>): ProductListSearch {
  const tab = PRODUCT_TABS.find((value) => value === search['tab'] && value !== 'all');
  const page = Number(search['page']);
  const size = PRODUCT_PAGE_SIZES.find((value) => value === Number(search['size']) && value !== 25);
  const q = readOptionalText(search['q'])?.slice(0, 255);
  const vendor = readOptionalText(search['vendor']);
  const type = readOptionalText(search['type']);
  return {
    ...(tab ? { tab } : {}),
    ...(q ? { q } : {}),
    ...(vendor ? { vendor } : {}),
    ...(type ? { type } : {}),
    ...(Number.isInteger(page) && page > 1 && page <= 10_000 ? { page } : {}),
    ...(size ? { size } : {}),
    ...(search['view'] === 'grid' ? { view: 'grid' as const } : {}),
  };
}

/** `/s/$storeId/products/import`: the import being worked on, so a refresh keeps its step. */
export interface ImportSearch {
  readonly id?: string;
}

/**
 * Reads the import screen's parameters (a UUID, as the API issues them).
 *
 * @param search - Raw search parameters.
 * @returns Only the valid ones.
 */
export function readImportSearch(search: Record<string, unknown>): ImportSearch {
  const id = readOptionalText(search['id']);
  return id && /^[0-9a-f-]{36}$/i.test(id) ? { id } : {};
}
