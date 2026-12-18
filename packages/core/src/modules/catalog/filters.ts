/**
 * The online store's collection filters (P3-05b): availability, the price shown in a market,
 * product type and option values, as one SQL condition on `products`, and the counts beside
 * each value. Groups are joined with AND, a group's values with OR; a group's counts apply
 * every other group's filters, so its own values stay visible.
 * @module catalog
 */
import type { TenantTransaction } from '@zkzok/db';
import { and, sql, type SQL } from 'drizzle-orm';
import type { MarketCountry, StoreCurrency, StorefrontLanguage } from '../stores/index.ts';
import {
  buildMembershipCondition,
  buildVariantStock,
  type CollectionMembership,
} from './collections.ts';
import {
  products,
  productOptions,
  productTranslations,
  productVariants,
  variantMarketPrices,
} from './schema.ts';
import { OUTER_PRODUCT_ID } from './service.ts';

/** Filters a shopper chose; a missing group does not filter. */
export interface ProductFilters {
  /** Products that can be bought now (`in`), or that cannot (`out`). */
  readonly availability?: 'in' | 'out';
  /** The shown price's bounds, in minor units of the market's currency. */
  readonly price?: { readonly minMinor?: number; readonly maxMinor?: number };
  readonly productTypes?: readonly string[];
  /** Option values by option name (in the store's language). */
  readonly options?: readonly { readonly name: string; readonly values: readonly string[] }[];
}

/** The market whose shown price is filtered and bounded. */
export interface ShownPriceMarket {
  readonly market: MarketCountry;
  /** The market's currency: products shown in another are left out of the price filter. */
  readonly currency: StoreCurrency;
  /** The store's currency, shown when a product lacks a price in the market. */
  readonly storeCurrency: StoreCurrency;
}

/** A filter group, as counted. */
type FilterGroup = 'availability' | 'price' | 'type' | `option:${string}`;

/** The most option names counted (the commonest), product types and values of an option. */
const FACET_LIMITS = { options: 3, types: 20, values: 30 } as const;

/**
 * Tells as SQL whether a product can be bought now: a variant that does not track stock,
 * sells when out, or has units (the rule of `isVariantAvailable`, online store).
 *
 * @returns The SQL test on `products`.
 * @see buildVariantStock - stock, from the inventory module.
 */
function buildAvailableCondition(): SQL {
  const stock = buildVariantStock(sql`${productVariants.id}`);
  return sql`exists (select 1 from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID} and (not ${productVariants.trackQuantity} or ${productVariants.continueSellingWhenOutOfStock} or ${stock} > 0))`;
}

/**
 * Builds a product's shown price in a market as SQL: the market's lowest price when every
 * variant has one there, else the store's lowest price (the rule of `chooseVariantPrices`).
 *
 * @param market - The market.
 * @returns The lowest amount (minor units) and its currency.
 */
function buildShownPrice(market: ShownPriceMarket): {
  readonly amount: SQL;
  readonly currency: SQL;
} {
  const pricedInMarket = sql`(exists (select 1 from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID}) and not exists (select 1 from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID} and not exists (select 1 from ${variantMarketPrices} where ${variantMarketPrices.variantId} = ${productVariants.id} and ${variantMarketPrices.market} = ${market.market})))`;
  const marketPrices = sql`from ${variantMarketPrices} where ${variantMarketPrices.productId} = ${OUTER_PRODUCT_ID} and ${variantMarketPrices.market} = ${market.market}`;
  return {
    amount: sql`(case when ${pricedInMarket} then (select min(${variantMarketPrices.priceMinor}) ${marketPrices}) else (select min(${productVariants.priceMinor}) from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID}) end)`,
    currency: sql`(case when ${pricedInMarket} then (select min(${variantMarketPrices.currency}) ${marketPrices}) else ${market.storeCurrency} end)`,
  };
}

/**
 * Tells as SQL whether a product has one of some values of an option.
 *
 * @param name - The option's name.
 * @param values - The values.
 * @returns The SQL test on `products`.
 */
function buildOptionCondition(name: string, values: readonly string[]): SQL {
  return sql`exists (select 1 from ${productOptions} where ${productOptions.productId} = ${OUTER_PRODUCT_ID} and ${productOptions.name} = ${name} and ${productOptions.values} && ${sql.param([...values])}::text[])`;
}

/**
 * Turns filters into one SQL condition on `products`, leaving one group out when its own
 * values are being counted.
 *
 * @param filters - The chosen filters.
 * @param market - The market of the shown price.
 * @param skip - The group not to apply.
 * @returns The condition, or undefined when nothing filters.
 */
export function buildProductFilterCondition(
  filters: ProductFilters,
  market: ShownPriceMarket,
  skip?: FilterGroup,
): SQL | undefined {
  const tests: SQL[] = [];
  if (filters.availability && skip !== 'availability') {
    const available = buildAvailableCondition();
    tests.push(filters.availability === 'in' ? available : sql`not ${available}`);
  }
  const { price } = filters;
  if (price && (price.minMinor !== undefined || price.maxMinor !== undefined) && skip !== 'price') {
    const shown = buildShownPrice(market);
    tests.push(sql`${shown.currency} = ${market.currency}`);
    if (price.minMinor !== undefined) tests.push(sql`${shown.amount} >= ${price.minMinor}`);
    if (price.maxMinor !== undefined) tests.push(sql`${shown.amount} <= ${price.maxMinor}`);
  }
  if (filters.productTypes?.length && skip !== 'type') {
    tests.push(sql`${products.productType} = any(${sql.param([...filters.productTypes])}::text[])`);
  }
  for (const option of filters.options ?? []) {
    if (option.values.length > 0 && skip !== `option:${option.name}`) {
      tests.push(buildOptionCondition(option.name, option.values));
    }
  }
  return and(...tests);
}

/** What a filtered list counts. */
export interface ProductFacetQuery {
  /** A collection's membership; null for every product. */
  readonly membership: CollectionMembership | null;
  readonly filters: ProductFilters;
  readonly market: ShownPriceMarket;
}

/** The counts beside each filter value, in the store's language. */
export interface ProductFacets {
  readonly availability: { readonly in: number; readonly out: number };
  /** The lowest and highest shown price in the market's currency; null without one. */
  readonly price: { readonly minMinor: number; readonly maxMinor: number } | null;
  readonly productTypes: readonly { readonly value: string; readonly count: number }[];
  readonly options: readonly {
    readonly name: string;
    readonly values: readonly { readonly value: string; readonly count: number }[];
  }[];
}

/**
 * Counts the products of a list (a collection, or all) beside each filter value, and bounds
 * their shown price. Each group is counted with every other group's filters applied. Only
 * products the transaction may see are counted (published ones, in the public context).
 *
 * @param tx - A public store transaction.
 * @param query - Membership, chosen filters and market.
 * @returns The counts.
 * @see buildProductFilterCondition - the same filters as the list.
 */
export async function listPublishedProductFacets(
  tx: TenantTransaction,
  query: ProductFacetQuery,
): Promise<ProductFacets> {
  const base = buildMembershipCondition(query.membership);
  const buildOtherGroupsCondition = (group: FilterGroup) =>
    and(base, buildProductFilterCondition(query.filters, query.market, group)) ?? sql`true`;
  const shown = buildShownPrice(query.market);
  const available = buildAvailableCondition();
  // The commonest option names of the list itself (no filter), so the sidebar stays still.
  // Values come in their usual place among the products' own (S, M, L), on average.
  const names = await tx.execute<{ name: string }>(
    sql`select ${productOptions.name} as name from ${productOptions} join ${products} on ${products.id} = ${productOptions.productId} where ${base ?? sql`true`} group by ${productOptions.name} order by count(*) desc, ${productOptions.name} limit ${FACET_LIMITS.options}`,
  );
  const [availability, price, types, ...options] = await Promise.all([
    tx.execute<{ available: boolean; count: number }>(
      sql`select ${available} as available, count(*)::int as count from ${products} where ${buildOtherGroupsCondition('availability')} group by 1`,
    ),
    tx.execute<{ min: number | null; max: number | null }>(
      sql`select min(${shown.amount})::int as min, max(${shown.amount})::int as max from ${products} where ${buildOtherGroupsCondition('price')} and ${shown.currency} = ${query.market.currency}`,
    ),
    tx.execute<{ value: string; count: number }>(
      sql`select ${products.productType} as value, count(*)::int as count from ${products} where ${buildOtherGroupsCondition('type')} and coalesce(${products.productType}, '') <> '' group by 1 order by 2 desc, 1 limit ${FACET_LIMITS.types}`,
    ),
    ...names.map(({ name }) =>
      tx.execute<{ value: string; count: number }>(
        sql`select value, count(distinct ${products.id})::int as count from ${products} join ${productOptions} on ${productOptions.productId} = ${products.id} and ${productOptions.name} = ${name} cross join unnest(${productOptions.values}) as value where ${buildOtherGroupsCondition(`option:${name}`)} group by value order by avg(array_position(${productOptions.values}, value)), value limit ${FACET_LIMITS.values}`,
      ),
    ),
  ]);
  const [bounds] = price;
  return {
    availability: {
      in: availability.find((row) => row.available)?.count ?? 0,
      out: availability.find((row) => !row.available)?.count ?? 0,
    },
    price:
      bounds && bounds.min !== null && bounds.max !== null
        ? { minMinor: bounds.min, maxMinor: bounds.max }
        : null,
    productTypes: types.map((row) => ({ value: row.value, count: row.count })),
    options: names.map(({ name }, index) => ({
      name,
      values: (options[index] ?? []).map((row) => ({
        value: row.value,
        count: row.count,
      })),
    })),
  };
}

/** An option's name and values in another language, by its name in the store's. */
export type OptionNameTranslations = ReadonlyMap<
  string,
  { readonly name: string | null; readonly values: Readonly<Record<string, string>> }
>;

/**
 * Reads how products name some options in a language (P2-05 translations, keyed there by
 * option id), merged by option name: the first product to translate a name or value wins.
 * Only published products, in the public context.
 *
 * @param tx - A public store transaction.
 * @param locale - The language.
 * @param names - The options' names in the store's language.
 * @returns The translations by name (missing names have none).
 */
export async function listOptionNameTranslations(
  tx: TenantTransaction,
  locale: StorefrontLanguage,
  names: readonly string[],
): Promise<OptionNameTranslations> {
  if (names.length === 0) return new Map();
  const rows = await tx.execute<{
    name: string;
    translation: { name?: string; values?: Record<string, string> } | null;
  }>(
    sql`select ${productOptions.name} as name, ${productTranslations.options} -> (${productOptions.id}::text) as translation from ${productOptions} join ${productTranslations} on ${productTranslations.productId} = ${productOptions.productId} and ${productTranslations.locale} = ${locale} where ${productOptions.name} = any(${sql.param([...names])}::text[]) and ${productTranslations.options} ? (${productOptions.id}::text) order by ${productOptions.productId} limit 500`,
  );
  const merged = new Map<string, { name: string | null; values: Record<string, string> }>();
  for (const { name, translation } of rows) {
    const entry = merged.get(name) ?? { name: null, values: {} };
    const translatedName = translation?.name?.trim();
    entry.name ??= translatedName === '' ? null : (translatedName ?? null);
    for (const [value, label] of Object.entries(translation?.values ?? {})) {
      if (label.trim() && !Object.hasOwn(entry.values, value)) entry.values[value] = label;
    }
    merged.set(name, entry);
  }
  return merged;
}
