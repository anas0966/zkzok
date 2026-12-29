/**
 * Section links under a page title (Figma 64, 93): the current one underlined, as the
 * router marks it the current page. The catalog and the online store share it.
 * @module admin
 */
import { Link } from '@tanstack/react-router';

/** The store sections that have links of their own. */
type StoreSectionPath =
  | '/s/$storeId/products'
  | '/s/$storeId/products/collections'
  | '/s/$storeId/online-store'
  | '/s/$storeId/online-store/pages'
  | '/s/$storeId/online-store/navigation'
  | '/s/$storeId/online-store/redirects'
  | '/s/$storeId/online-store/preferences'
  | '/s/$storeId/online-store/search';

/** A section link. */
export interface SectionNavItem {
  /** The route, under `/s/$storeId`. */
  readonly to: StoreSectionPath;
  readonly label: string;
  /** Whether it is current only on its own path (not on the paths below it). */
  readonly exact?: boolean;
}

/**
 * The section links.
 *
 * @param props - The navigation's name, the store, and the links.
 * @param props.label - The navigation's accessible name.
 * @param props.storeId - The store.
 * @param props.items - The links.
 * @returns The navigation.
 */
export function SectionNav({
  label,
  storeId,
  items,
}: {
  readonly label: string;
  readonly storeId: string;
  readonly items: readonly SectionNavItem[];
}): React.JSX.Element {
  return (
    <nav aria-label={label} className="flex gap-6 overflow-x-auto border-b border-border">
      {items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          params={{ storeId }}
          activeOptions={{ exact: item.exact ?? false, includeSearch: false }}
          className="-mb-px shrink-0 border-b-2 border-transparent px-1 pb-2 text-label-default text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:border-foreground aria-[current=page]:text-foreground"
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
