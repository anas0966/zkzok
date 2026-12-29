/**
 * The command palette (Figma 82, P5-11): ⌘K (Ctrl+K) or the header's search opens it in the
 * current store. Typing finds the store's products (by the search engine), orders and
 * customers, and the actions the person may take; ↑↓ move, Enter opens, Esc closes. It is a
 * combobox over a listbox of groups, so a screen reader hears the field, each result and its
 * group. Only the areas the person may see are searched, and only their actions are offered.
 * @module admin
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { normalizeSearchText } from '@zkzok/core/catalog/rules';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { useI18n } from '@zkzok/i18n/react';
import { CommandDialogContent, Dialog, Icon, type IconName } from '@zkzok/ui';
import { useEffect, useId, useState } from 'react';
import { buildProductStoreQuery } from './catalog-reads.ts';
import { requestPaletteResults, type PaletteResults } from './command-palette-api.ts';
import type { AdminCatalog } from './messages.ts';
import { useDebouncedValue } from './store-route.ts';

/** Milliseconds of quiet typing before the palette searches. */
const SEARCH_DELAY_MS = 200;

/** A store area, as the permissions name it. */
type PaletteArea = 'products' | 'orders' | 'customers' | 'onlineStore' | 'settings';

/** A quick action: its label, icon, its path under the store, and the access it needs. */
interface PaletteAction {
  readonly label: keyof AdminCatalog;
  readonly icon: IconName;
  readonly section: string;
  readonly area: PaletteArea;
  readonly access: 'view' | 'edit';
}

/** The quick actions, in the order offered. */
const PALETTE_ACTIONS: readonly PaletteAction[] = [
  {
    label: 'admin.palette.action.addProduct',
    icon: 'plus',
    section: 'products/new',
    area: 'products',
    access: 'edit',
  },
  {
    label: 'admin.palette.action.orders',
    icon: 'cart',
    section: 'orders',
    area: 'orders',
    access: 'view',
  },
  {
    label: 'admin.palette.action.products',
    icon: 'tag',
    section: 'products',
    area: 'products',
    access: 'view',
  },
  {
    label: 'admin.palette.action.customers',
    icon: 'users',
    section: 'customers',
    area: 'customers',
    access: 'view',
  },
  {
    label: 'admin.palette.action.inventory',
    icon: 'box',
    section: 'inventory',
    area: 'products',
    access: 'view',
  },
  {
    label: 'admin.palette.action.onlineStore',
    icon: 'globe',
    section: 'online-store',
    area: 'onlineStore',
    access: 'view',
  },
  {
    label: 'admin.palette.action.synonyms',
    icon: 'search',
    section: 'online-store/search',
    area: 'onlineStore',
    access: 'view',
  },
  {
    label: 'admin.palette.action.settings',
    icon: 'settings',
    section: 'settings',
    area: 'settings',
    access: 'view',
  },
];

/** One result row: its group, label, detail and the admin path it opens. */
export interface PaletteItem {
  readonly id: string;
  readonly group: 'actions' | 'products' | 'orders' | 'customers';
  readonly icon: IconName;
  readonly label: string;
  readonly detail: string;
  readonly path: string;
}

/** A person's grants in the store, as the store context reads them. */
type StoreGrants = readonly { readonly area: string; readonly level: string }[];

/**
 * Tells whether a person's grants reach an area at a level.
 *
 * @param grants - Their grants in the store.
 * @param area - The area.
 * @param access - View or edit.
 * @returns True when they may.
 * @see hasAccess - the rule.
 */
function canReach(grants: StoreGrants, area: PaletteArea, access: 'view' | 'edit'): boolean {
  const grant = grants.find((row) => row.area === area);
  return hasAccess(grant as Parameters<typeof hasAccess>[0], access);
}

/**
 * Folds a text for comparing labels: Arabic spellings of one word made one, and case.
 *
 * @param text - The text.
 * @returns The folded text.
 * @see normalizeSearchText - the Arabic folding.
 */
function normalizeLabel(text: string): string {
  return normalizeSearchText(text).toLowerCase().trim();
}

/**
 * Builds the palette's rows: the actions the person may take whose label holds the text, then
 * the products, orders and customers found.
 *
 * @param input - What builds them.
 * @param input.storeId - The store.
 * @param input.text - The typed text.
 * @param input.grants - The person's grants in the store.
 * @param input.results - What the search found, if it has answered.
 * @param input.translate - The translator of the admin's messages.
 * @returns The rows, in display order.
 */
export function buildPaletteItems({
  storeId,
  text,
  grants,
  results,
  translate,
}: {
  readonly storeId: string;
  readonly text: string;
  readonly grants: StoreGrants;
  readonly results: PaletteResults | undefined;
  readonly translate: (key: keyof AdminCatalog, values?: Record<string, string | number>) => string;
}): PaletteItem[] {
  const typed = normalizeLabel(text);
  const base = `/s/${encodeURIComponent(storeId)}`;
  const actions = PALETTE_ACTIONS.filter(
    (action) =>
      canReach(grants, action.area, action.access) &&
      normalizeLabel(translate(action.label)).includes(typed),
  ).map((action): PaletteItem => ({
    id: `action-${action.label}`,
    group: 'actions',
    icon: action.icon,
    label: translate(action.label),
    detail: '',
    path: action.section ? `${base}/${action.section}` : base,
  }));
  if (!results) return actions;
  return [
    ...actions,
    ...results.products.map((product): PaletteItem => ({
      id: `product-${product.id}`,
      group: 'products',
      icon: 'tag',
      label: product.title,
      detail: product.sku ?? product.vendor ?? '',
      path: `${base}/products/${encodeURIComponent(product.id)}`,
    })),
    ...results.orders.map((order): PaletteItem => ({
      id: `order-${order.id}`,
      group: 'orders',
      icon: 'cart',
      label: translate('admin.palette.orderNumber', { number: order.number }),
      detail: order.customerName,
      path: `${base}/orders/${encodeURIComponent(order.id)}`,
    })),
    ...results.customers.map((customer): PaletteItem => ({
      id: `customer-${customer.id}`,
      group: 'customers',
      icon: 'user',
      label: `${customer.firstName} ${customer.lastName}`.trim(),
      detail: customer.email ?? customer.phone ?? '',
      path: `${base}/customers/${encodeURIComponent(customer.id)}`,
    })),
  ];
}

/** The groups, in display order, with their heading keys. */
const PALETTE_GROUPS = [
  ['actions', 'admin.palette.group.actions'],
  ['products', 'admin.palette.group.products'],
  ['orders', 'admin.palette.group.orders'],
  ['customers', 'admin.palette.group.customers'],
] as const satisfies readonly (readonly [PaletteItem['group'], keyof AdminCatalog])[];

/**
 * A key as the footer shows it.
 *
 * @param props - The key's text.
 * @param props.children - The text.
 * @returns The key.
 */
function KeyHint({ children }: { readonly children: string }): React.JSX.Element {
  return (
    <kbd className="rounded border border-border bg-muted px-1.5 font-sans text-label-small text-muted-foreground">
      {children}
    </kbd>
  );
}

/**
 * The palette in the current store.
 *
 * @param props - The store, and whether it is open.
 * @param props.storeId - The store.
 * @param props.open - Whether it is open.
 * @param props.onOpenChange - Opens or closes it.
 * @returns The dialog.
 * @see buildPaletteItems - its rows.
 */
export function CommandPalette({
  storeId,
  open,
  onOpenChange,
}: {
  readonly storeId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const listId = useId();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const typed = useDebouncedValue(text.trim(), SEARCH_DELAY_MS);
  const store = useQuery({ ...buildProductStoreQuery(storeId), enabled: open });
  const grants = store.data?.permissions ?? [];
  const areas = {
    products: canReach(grants, 'products', 'view'),
    orders: canReach(grants, 'orders', 'view'),
    customers: canReach(grants, 'customers', 'view'),
  };
  const canSearch = Object.values(areas).some(Boolean);
  const searching = open && typed.length > 0 && canSearch;
  const results = useQuery({
    queryKey: ['palette', storeId, typed, areas],
    queryFn: () => requestPaletteResults(storeId, typed, areas),
    enabled: searching,
    placeholderData: keepPreviousData,
  });
  const items = buildPaletteItems({
    storeId,
    text,
    grants,
    results: searching ? results.data : undefined,
    translate: t,
  });
  const current = Math.min(active, Math.max(items.length - 1, 0));
  // Typed but not answered yet (still within the pause, or the request is out).
  const waiting = canSearch && text.trim() !== '' && (text.trim() !== typed || results.isFetching);

  // Each opening starts empty; each new text starts at the first row.
  useEffect(() => {
    if (open) setText('');
  }, [open]);
  useEffect(() => {
    setActive(0);
  }, [text, results.data]);

  /**
   * Opens a row's page and closes the palette.
   *
   * @param item - The row.
   */
  const openItem = (item: PaletteItem): void => {
    onOpenChange(false);
    void navigate({ href: item.path });
  };
  const buildOptionId = (item: PaletteItem) => `${listId}-${item.id}`;
  const activeItem = items[current];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <CommandDialogContent title={t('admin.palette.title')}>
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Icon name="search" className="text-muted-foreground" />
          <input
            role="combobox"
            aria-label={t('admin.palette.title')}
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeItem ? buildOptionId(activeItem) : undefined}
            className="min-w-0 flex-1 bg-transparent text-body-default outline-none placeholder:text-muted-foreground"
            placeholder={t('admin.palette.placeholder')}
            value={text}
            dir="auto"
            onChange={(event) => {
              setText(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const step = event.key === 'ArrowDown' ? 1 : -1;
                setActive((current + step + items.length) % Math.max(items.length, 1));
              } else if (event.key === 'Enter' && activeItem) {
                event.preventDefault();
                openItem(activeItem);
              }
            }}
          />
          <KeyHint>{t('admin.palette.key.escape')}</KeyHint>
        </div>
        <div id={listId} role="listbox" className="min-h-0 flex-1 overflow-y-auto p-2">
          {PALETTE_GROUPS.map(([group, heading]) => {
            const rows = items.filter((item) => item.group === group);
            if (rows.length === 0) return null;
            const headingId = `${listId}-${group}`;
            return (
              <div key={group} role="group" aria-labelledby={headingId} className="pb-2">
                <div id={headingId} className="px-2 py-1.5 text-label-small text-muted-foreground">
                  {t(heading)}
                </div>
                {rows.map((item) => {
                  const selected = item === activeItem;
                  return (
                    <div
                      key={item.id}
                      id={buildOptionId(item)}
                      role="option"
                      aria-selected={selected}
                      className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-body-default aria-selected:bg-accent"
                      onMouseMove={() => {
                        setActive(items.indexOf(item));
                      }}
                      onClick={() => {
                        openItem(item);
                      }}
                    >
                      <Icon name={item.icon} className="shrink-0 text-muted-foreground" />
                      <bdi className="truncate">{item.label}</bdi>
                      {item.detail && (
                        <bdi className="truncate text-body-small text-muted-foreground">
                          {item.detail}
                        </bdi>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {items.length === 0 && (
            <p
              className="px-2 py-6 text-center text-body-default text-muted-foreground"
              role="status"
            >
              {waiting
                ? t('admin.palette.searching')
                : t('admin.palette.empty', { text: text.trim() })}
            </p>
          )}
        </div>
        <div className="flex items-center gap-4 border-t border-border bg-muted/40 px-4 py-2 text-label-small text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <KeyHint>{t('admin.palette.key.arrows')}</KeyHint>
            {t('admin.palette.hint.navigate')}
          </span>
          <span className="flex items-center gap-1.5">
            <KeyHint>{t('admin.palette.key.enter')}</KeyHint>
            {t('admin.palette.hint.open')}
          </span>
          <span className="flex items-center gap-1.5">
            <KeyHint>{t('admin.palette.key.escape')}</KeyHint>
            {t('admin.palette.hint.close')}
          </span>
        </div>
      </CommandDialogContent>
    </Dialog>
  );
}
