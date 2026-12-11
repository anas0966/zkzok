/**
 * The catalog's section links under the page title (Figma 64): Products and Collections.
 * Inventory joins them with its screen (P2-08).
 * @module admin
 */
import { Link } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import { mergeClassNames } from '@zkzok/ui';
import type { ProductCatalog } from './messages.ts';

/**
 * The section links, the current one underlined (the router marks it as the current page).
 *
 * @param props - The store, and which section is open.
 * @param props.storeId - The store.
 * @param props.current - The open section.
 * @returns The navigation.
 */
export function CatalogNav({
  storeId,
  current,
}: {
  readonly storeId: string;
  readonly current: 'products' | 'collections';
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const linkClass = (section: 'products' | 'collections') =>
    mergeClassNames(
      '-mb-px border-b-2 px-1 pb-2 text-label-default outline-none focus-visible:ring-2 focus-visible:ring-ring',
      current === section
        ? 'border-foreground text-foreground'
        : 'border-transparent text-muted-foreground hover:text-foreground',
    );
  return (
    <nav aria-label={t('admin.catalogNav.label')} className="flex gap-6 border-b border-border">
      <Link
        to="/s/$storeId/products"
        params={{ storeId }}
        // Collections live under /products: only the list itself is "Products".
        activeOptions={{ exact: true, includeSearch: false }}
        className={linkClass('products')}
      >
        {t('admin.catalogNav.products')}
      </Link>
      <Link
        to="/s/$storeId/products/collections"
        params={{ storeId }}
        className={linkClass('collections')}
      >
        {t('admin.catalogNav.collections')}
      </Link>
    </nav>
  );
}
