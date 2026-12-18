/**
 * Search suggestions (P3-05a, 235): `/search/suggest?q=` answers the `search-suggest` island
 * with a few products, each with its address, price as text and image, and the link to all
 * results. Every text is formatted here, in the page's language; the island writes none.
 * @module storefront
 */
import { formatMinorRange } from '@zkzok/core/stores/money';
import type { SupportedLocale } from '@zkzok/i18n/locales';
import type { PlatformApiClient, PlatformStore } from './platform-api.ts';
import { buildLocalePrefix } from './routes.ts';
import { translateThemeText, type Theme } from './theme.ts';

/** Products suggested at most. */
const SUGGESTION_COUNT = 5;

/** The shortest search that is suggested for. */
const MIN_QUERY_LENGTH = 2;

/** The longest search accepted, as the search page's. */
const MAX_QUERY_LENGTH = 100;

/** The answer of `/search/suggest`. */
export interface SearchSuggestions {
  readonly products: readonly {
    readonly title: string;
    readonly url: string;
    readonly price: string;
    readonly image: { readonly src: string; readonly alt: string } | null;
  }[];
  readonly url: string;
  readonly allLabel: string;
  readonly status: string;
}

/**
 * Suggests products for a search in the store, in the page's language and market.
 *
 * @param api - The platform API client.
 * @param theme - The store's theme (its texts).
 * @param store - The public store.
 * @param locale - The page's language.
 * @param url - The request URL (`q`).
 * @returns The suggestions (none under two letters).
 * @throws PlatformApiUnavailableError when the platform cannot answer.
 */
export async function buildSearchSuggestions(
  api: PlatformApiClient,
  theme: Theme,
  store: PlatformStore,
  locale: SupportedLocale,
  url: URL,
): Promise<SearchSuggestions> {
  const query = (url.searchParams.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH);
  const prefix = buildLocalePrefix(locale, store);
  const page =
    query.length >= MIN_QUERY_LENGTH
      ? await api.listProducts(store.id, {
          locale,
          market: store.market.country,
          q: query,
          pageSize: SUGGESTION_COUNT,
        })
      : null;
  const items = page?.items ?? [];
  return {
    products: items.map((card) => ({
      title: card.title,
      url: `${prefix}/products/${encodeURIComponent(card.handle)}`,
      price: card.price
        ? formatMinorRange(
            locale,
            card.price.min.amountMinor,
            card.price.max.amountMinor,
            card.price.min.currency,
          )
        : '',
      image: card.image ? { src: card.image.src, alt: card.image.alt } : null,
    })),
    url: `${prefix}/search?${new URLSearchParams({ q: query }).toString()}`,
    allLabel: translateThemeText(theme, locale, 'search.all_results', { query }),
    status: translateThemeText(theme, locale, 'search.suggest_status', {
      count: page?.total ?? 0,
    }),
  };
}
