/**
 * The default theme (P3-04a): its files gathered for the Worker. Liquid and CSS arrive as
 * text (wrangler's `Text` rule; `createTextImportPlugin` in tests), JSON as data.
 * @module storefront
 */
import tokens from '@zkzok/ui/tokens.css';
import type { Theme } from '../../src/theme.ts';
import stylesheet from './assets/theme.css';
import islands from './islands.json' with { type: 'json' };
import layout from './layout/theme.liquid';
import ar from './locales/ar.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import announcement from './sections/announcement.liquid';
import cartDrawer from './sections/cart-drawer.liquid';
import collectionList from './sections/collection-list.liquid';
import featuredProducts from './sections/featured-products.liquid';
import footerGroup from './sections/footer-group.json' with { type: 'json' };
import footer from './sections/footer.liquid';
import headerGroup from './sections/header-group.json' with { type: 'json' };
import header from './sections/header.liquid';
import hero from './sections/hero.liquid';
import main404 from './sections/main-404.liquid';
import mainCart from './sections/main-cart.liquid';
import mainCheckout from './sections/main-checkout.liquid';
import mainCollection from './sections/main-collection.liquid';
import mainAccount from './sections/main-account.liquid';
import mainOrder from './sections/main-order.liquid';
import mainPage from './sections/main-page.liquid';
import mainClosed from './sections/main-closed.liquid';
import mainPassword from './sections/main-password.liquid';
import mainProduct from './sections/main-product.liquid';
import mainSearch from './sections/main-search.liquid';
import relatedProducts from './sections/related-products.liquid';
import story from './sections/story.liquid';
import values from './sections/values.liquid';
import accountOrders from './snippets/account-orders.liquid';
import address from './snippets/address.liquid';
import breadcrumbs from './snippets/breadcrumbs.liquid';
import cartLines from './snippets/cart-lines.liquid';
import consentBanner from './snippets/consent-banner.liquid';
import filters from './snippets/filters.liquid';
import freeShipping from './snippets/free-shipping.liquid';
import icon from './snippets/icon.liquid';
import image from './snippets/image.liquid';
import listing from './snippets/listing.liquid';
import navLink from './snippets/nav-link.liquid';
import orderTotals from './snippets/order-totals.liquid';
import price from './snippets/price.liquid';
import productCard from './snippets/product-card.liquid';
import productGrid from './snippets/product-grid.liquid';
import searchForm from './snippets/search-form.liquid';
import notFoundTemplate from './templates/404.json' with { type: 'json' };
import cartTemplate from './templates/cart.json' with { type: 'json' };
import checkoutTemplate from './templates/checkout.json' with { type: 'json' };
import collectionTemplate from './templates/collection.json' with { type: 'json' };
import indexTemplate from './templates/index.json' with { type: 'json' };
import accountTemplate from './templates/account.json' with { type: 'json' };
import orderTemplate from './templates/order.json' with { type: 'json' };
import pageTemplate from './templates/page.json' with { type: 'json' };
import closedTemplate from './templates/closed.json' with { type: 'json' };
import passwordTemplate from './templates/password.json' with { type: 'json' };
import productTemplate from './templates/product.json' with { type: 'json' };
import searchTemplate from './templates/search.json' with { type: 'json' };

/** Design-token variables that Tailwind's `@theme` block defines: corners and shadows. */
const THEME_BLOCK_VARIABLES = /^\s*(--(?:radius|shadow)-[a-z0-9-]+:[^;]+;)$/gmu;

/**
 * Keeps the design tokens' variables only: the `:root` and `:lang(ar)` blocks, and the
 * corners and shadows Tailwind's `@theme` blocks define (as a `:root` block). The rest of
 * `tokens.css` (Tailwind's `@utility`, its colour aliases, the admin's dark mode) is not the
 * storefront's, and every byte is inlined in each page.
 *
 * @param css - The tokens file.
 * @returns Its variable blocks.
 */
export function extractTokenVariables(css: string): string {
  const blocks = [...css.matchAll(/^(?::root|:lang\(ar\)) \{[^}]*\}/gmu)].map((match) => match[0]);
  const themeBlocks = [...css.matchAll(/^@theme inline \{([^}]*)\}/gmu)]
    .map((match) => match[1] ?? '')
    .join('\n');
  const shapes = [...themeBlocks.matchAll(THEME_BLOCK_VARIABLES)].map(
    (match) => `  ${match[1] ?? ''}`,
  );
  return [...blocks, `:root {\n${shapes.join('\n')}\n}`].join('\n');
}

/** The default theme. */
export const DEFAULT_THEME: Theme = {
  name: 'default',
  files: {
    'layout/theme.liquid': layout,
    'sections/announcement.liquid': announcement,
    'sections/header.liquid': header,
    'sections/footer.liquid': footer,
    'sections/hero.liquid': hero,
    'sections/values.liquid': values,
    'sections/story.liquid': story,
    'sections/collection-list.liquid': collectionList,
    'sections/featured-products.liquid': featuredProducts,
    'sections/main-collection.liquid': mainCollection,
    'sections/main-page.liquid': mainPage,
    'sections/main-closed.liquid': mainClosed,
    'sections/main-password.liquid': mainPassword,
    'sections/main-product.liquid': mainProduct,
    'sections/main-search.liquid': mainSearch,
    'sections/main-404.liquid': main404,
    'sections/main-cart.liquid': mainCart,
    'sections/main-checkout.liquid': mainCheckout,
    'sections/main-order.liquid': mainOrder,
    'sections/main-account.liquid': mainAccount,
    'sections/cart-drawer.liquid': cartDrawer,
    'sections/related-products.liquid': relatedProducts,
    'snippets/account-orders.liquid': accountOrders,
    'snippets/address.liquid': address,
    'snippets/breadcrumbs.liquid': breadcrumbs,
    'snippets/cart-lines.liquid': cartLines,
    'snippets/free-shipping.liquid': freeShipping,
    'snippets/consent-banner.liquid': consentBanner,
    'snippets/filters.liquid': filters,
    'snippets/icon.liquid': icon,
    'snippets/image.liquid': image,
    'snippets/listing.liquid': listing,
    'snippets/nav-link.liquid': navLink,
    'snippets/order-totals.liquid': orderTotals,
    'snippets/price.liquid': price,
    'snippets/product-card.liquid': productCard,
    'snippets/product-grid.liquid': productGrid,
    'snippets/search-form.liquid': searchForm,
  },
  templates: {
    index: indexTemplate,
    collection: collectionTemplate,
    product: productTemplate,
    page: pageTemplate,
    password: passwordTemplate,
    closed: closedTemplate,
    search: searchTemplate,
    cart: cartTemplate,
    checkout: checkoutTemplate,
    order: orderTemplate,
    account: accountTemplate,
    '404': notFoundTemplate,
  },
  groups: { header: headerGroup, footer: footerGroup },
  locales: { ar, en },
  stylesheet: `${extractTokenVariables(tokens)}\n${stylesheet}`,
  islands,
};
