/**
 * Pieces the catalog screens share (products and collections, P2-04 and P2-06): the store with
 * the person's `products` access, query keys, a retry rule for records that are not there, selection of
 * list rows, and the alert a list shows when it cannot load.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Button } from '@zkzok/ui';
import { useState } from 'react';
import { GraphqlRequestError } from './graphql-client.ts';
import type { ProductCatalog } from './messages.ts';
import { fetchProductStore, type ProductStore } from './products-api.ts';

/**
 * Builds a query key of the product screens. Every key of a store's catalog starts with
 * `['products', storeId]`, so one invalidation refreshes lists, facets and products together.
 *
 * @param storeId - The store.
 * @param parts - What is cached: `'store'`, `'facets'`, `'list', search`, `'product', id`.
 * @returns The key.
 */
export function buildProductQueryKey(storeId: string, ...parts: readonly unknown[]): unknown[] {
  return ['products', storeId, ...parts];
}

/** The store as a catalog screen needs it. */
export interface CatalogStoreAccess {
  /** The store query (its error and loading state). */
  readonly store: ReturnType<typeof useQuery<ProductStore | null>>;
  /** The store's default currency (USD until it has loaded). */
  readonly currency: StoreCurrency;
  /** Whether the person may change the catalog (`products: edit`). */
  readonly canEdit: boolean;
  /** Whether the person may export the catalog and its stock (`products: export`). */
  readonly canExport: boolean;
}

/**
 * Reads the store with the person's `products` access, cached for every catalog screen.
 *
 * @param storeId - The store.
 * @returns The store query, its currency, and whether the person may edit and export.
 */
export function useCatalogStoreAccess(storeId: string): CatalogStoreAccess {
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const grant = store.data?.permissions.find((row) => row.area === 'products');
  return {
    store,
    currency: store.data?.defaultCurrency ?? 'USD',
    canEdit: hasAccess(grant, 'edit'),
    canExport: hasAccess(grant, 'export'),
  };
}

/**
 * Whether to ask again for a record: up to three times, never when it is not there (or not
 * the person's), since asking again will not make it appear.
 *
 * @param count - Attempts so far.
 * @param error - What the last one threw.
 * @returns True to try again.
 */
export function shouldRetryUnlessMissing(count: number, error: unknown): boolean {
  return !(error instanceof GraphqlRequestError && error.code === 'NOT_FOUND') && count < 3;
}

/** The rows chosen in a list, with ways to change them. */
export interface RowSelection {
  readonly selected: ReadonlySet<string>;
  /** Chooses a row, or lets it go. */
  readonly toggle: (id: string) => void;
  /** Chooses every given row, or none when all already are. */
  readonly toggleAll: (ids: readonly string[]) => void;
  /** Lets every row go. */
  readonly clear: () => void;
}

/**
 * Keeps the rows chosen in a list for bulk actions.
 *
 * @returns The selection and its changes.
 */
export function useRowSelection(): RowSelection {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  return {
    selected,
    toggle: (id) => {
      setSelected((previous) => {
        const next = new Set(previous);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    toggleAll: (ids) => {
      setSelected((previous) => (ids.every((id) => previous.has(id)) ? new Set() : new Set(ids)));
    },
    clear: () => {
      setSelected(new Set());
    },
  };
}

/**
 * The alert a list shows when it cannot load, with a button to try again.
 *
 * @param props - The message and how to try again.
 * @param props.title - What could not load.
 * @param props.onRetry - Loads again.
 * @returns The alert.
 */
export function LoadErrorAlert({
  title,
  onRetry,
}: {
  readonly title: string;
  readonly onRetry: () => void;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  return (
    <Alert variant="destructive" title={title} role="alert">
      <Button variant="outline" icon="refresh" className="mt-2" onClick={onRetry}>
        {t('common.retry')}
      </Button>
    </Alert>
  );
}
