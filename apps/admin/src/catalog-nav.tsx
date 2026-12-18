/**
 * The catalog's section links under the page title (Figma 64): Products and Collections.
 * Inventory joins them with its screen (P2-08).
 * @module admin
 */
import { useI18n } from '@zkzok/i18n/react';
import type { ProductCatalog } from './messages.ts';
import { SectionNav } from './section-nav.tsx';

/**
 * The catalog's section links.
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The navigation.
 * @see SectionNav - the shared links.
 */
export function CatalogNav({ storeId }: { readonly storeId: string }): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  return (
    <SectionNav
      label={t('admin.catalogNav.label')}
      storeId={storeId}
      items={[
        // Collections live under /products: only the list itself is "Products".
        { to: '/s/$storeId/products', label: t('admin.catalogNav.products'), exact: true },
        { to: '/s/$storeId/products/collections', label: t('admin.catalogNav.collections') },
      ]}
    />
  );
}
