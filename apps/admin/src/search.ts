/**
 * Search parameters of the screens: one reader per screen, used by the router to validate the
 * URL and by the page to read it. Kept apart from the screens' GraphQL documents, which the
 * router would otherwise carry into the first load (P5-01).
 * @module admin
 */
import type { ReturnStatus } from './returns-api.ts';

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

/** The returns list's statuses, in its tabs' order (59). */
export const RETURN_TABS = ['requested', 'approved', 'received', 'closed', 'declined'] as const;

/** The returns list's parameters in the address (`?status=approved&page=2`). */
export interface ReturnListSearch {
  readonly status?: Exclude<ReturnStatus, 'requested'>;
  readonly page?: number;
}

/**
 * Reads the returns list's parameters from the address, dropping anything that is not one.
 *
 * @param search - The address's parameters.
 * @returns The parameters.
 */
export function readReturnListSearch(search: Readonly<Record<string, unknown>>): ReturnListSearch {
  const { status, page } = search;
  const number = typeof page === 'number' ? page : Number(page);
  return {
    ...(typeof status === 'string' &&
    status !== 'requested' &&
    (RETURN_TABS as readonly string[]).includes(status)
      ? { status: status as Exclude<ReturnStatus, 'requested'> }
      : {}),
    ...(Number.isInteger(number) && number > 1 && number <= 10_000 ? { page: number } : {}),
  };
}

/** How the list sorts (screen 20). */
export const CUSTOMER_SORTS = ['newest', 'spent', 'orders', 'lastOrder'] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

/** The list's parameters in the address (`?q=rana&sort=spent&page=2`). */
export interface CustomerListSearch {
  readonly q?: string;
  readonly sort?: Exclude<CustomerSort, 'newest'>;
  readonly page?: number;
}

/**
 * Reads the list's parameters from the address, dropping anything that is not one.
 *
 * @param search - The address's parameters.
 * @returns The parameters.
 */
export function readCustomerListSearch(
  search: Readonly<Record<string, unknown>>,
): CustomerListSearch {
  const { q, sort, page } = search;
  const number = typeof page === 'number' ? page : Number(page);
  return {
    ...(typeof q === 'string' && q.trim() !== '' ? { q: q.trim().slice(0, 100) } : {}),
    ...(typeof sort === 'string' &&
    sort !== 'newest' &&
    (CUSTOMER_SORTS as readonly string[]).includes(sort)
      ? { sort: sort as Exclude<CustomerSort, 'newest'> }
      : {}),
    ...(Number.isInteger(number) && number > 1 && number <= 10_000 ? { page: number } : {}),
  };
}

/**
 * Reads the screen's address query: its page.
 *
 * @param search - The address's query values.
 * @returns The page, when past the first.
 */
export function readAbandonedSearch(search: unknown): { readonly page?: number } {
  const page = Number((search as { page?: unknown } | null)?.page);
  return Number.isInteger(page) && page > 1 ? { page } : {};
}
