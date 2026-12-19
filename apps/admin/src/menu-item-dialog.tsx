/**
 * The dialog that adds or edits a menu item (P3-06c, screen 96): its title in the language
 * being edited, and where it goes: the home page, search, one of the store's collections,
 * products (searched) or pages, or a web address or path.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  FormField,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@zkzok/ui';
import { useEffect, useState } from 'react';
import { fetchProductList } from './catalog-reads.ts';
import { buildCollectionListQuery } from './collections-api.ts';
import { buildContentPageQueryKey, requestContentPages } from './content-pages-api.ts';
import { readPageTitle } from './content-pages-page.tsx';
import { createMenuItemKey, type MenuItemForm, type MenuLinkForm } from './menu-form.ts';
import type { OnlineStoreCatalog } from './messages.ts';

/** The kinds of link an item may have, in the order the dialog offers them. */
const LINK_TYPES = ['collection', 'product', 'page', 'home', 'search', 'url'] as const;

/** One kind of link. */
type LinkType = (typeof LINK_TYPES)[number];

/** A link the platform takes: a web address, or a path of the store (as the API checks). */
const CUSTOM_URL = /^(?:https?:\/\/[^\s/][^\s]*|\/(?!\/)[^\s]*)$/u;

/**
 * Builds the item's link from the dialog's choices, or null when it is not complete.
 *
 * @param type - The kind of link.
 * @param targetId - The chosen collection, product or page.
 * @param url - The typed address.
 * @returns The link, or null.
 */
function buildMenuLink(type: LinkType, targetId: string, url: string): MenuLinkForm | null {
  if (type === 'home' || type === 'search') return { type };
  if (type === 'url') return CUSTOM_URL.test(url.trim()) ? { type, url: url.trim() } : null;
  return targetId ? { type, id: targetId } : null;
}

/** Props of `MenuItemDialog`. */
export interface MenuItemDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly storeId: string;
  /** The language whose title is edited. */
  readonly locale: string;
  /** The store's language, for pages' titles. */
  readonly defaultLanguage: string;
  /** The item edited, or null for a new one. */
  readonly item: MenuItemForm | null;
  /** The edited item's target's name, when it links to one. */
  readonly targetTitle: string | null;
  /** Saves the item, with its target's name for the editor's list. */
  readonly onSave: (item: MenuItemForm, targetTitle: string | null) => void;
}

/**
 * The item dialog.
 *
 * @param props - Whether it is open, the store, the language, the item and what to do.
 * @returns The dialog.
 */
export function MenuItemDialog({
  open,
  onOpenChange,
  storeId,
  locale,
  defaultLanguage,
  item,
  targetTitle,
  onSave,
}: MenuItemDialogProps): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const [title, setTitle] = useState('');
  const [type, setType] = useState<LinkType>('collection');
  const [targetId, setTargetId] = useState('');
  const [url, setUrl] = useState('');
  const [search, setSearch] = useState('');
  const [productTitle, setProductTitle] = useState<string | null>(null);

  // Each opening starts from the item (or a blank one).
  useEffect(() => {
    if (!open) return;
    const link = item?.link;
    setTitle(item?.title[locale] ?? '');
    setType(link?.type ?? 'collection');
    setTargetId(link && 'id' in link ? link.id : '');
    setUrl(link?.type === 'url' ? link.url : '');
    setSearch('');
    setProductTitle(link?.type === 'product' ? targetTitle : null);
  }, [open, item, locale, targetTitle]);

  const collections = useQuery({
    ...buildCollectionListQuery(storeId),
    enabled: open && type === 'collection',
  });
  const pages = useQuery({
    queryKey: buildContentPageQueryKey(storeId),
    queryFn: () => requestContentPages(storeId),
    enabled: open && type === 'page',
  });
  const query = search.trim();
  const products = useQuery({
    queryKey: ['menu-product-search', storeId, query],
    queryFn: () => fetchProductList(storeId, { search: query, pageSize: 8 }),
    enabled: open && type === 'product' && query.length > 0,
  });

  const link = buildMenuLink(type, targetId, url);
  const urlInvalid = type === 'url' && url.trim() !== '' && link === null;
  const ready = title.trim() !== '' && link !== null;
  const readChosenTitle = (): string | null => {
    if (type === 'product') return productTitle;
    if (type === 'collection') {
      return collections.data?.find((collection) => collection.id === targetId)?.title ?? null;
    }
    if (type === 'page') {
      const page = pages.data?.find((entry) => entry.id === targetId);
      return page ? readPageTitle(page, locale, defaultLanguage) || page.handle : null;
    }
    return null;
  };
  const save = () => {
    if (!link) return;
    onSave(
      {
        key: item?.key ?? createMenuItemKey(),
        title: { ...item?.title, [locale]: title },
        link,
        children: item?.children ?? [],
      },
      readChosenTitle(),
    );
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t(item ? 'onlineStore.menus.dialog.editTitle' : 'onlineStore.menus.dialog.addTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button type="button" disabled={!ready} onClick={save}>
              {t('onlineStore.menus.dialog.done')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <FormField label={t('onlineStore.menus.dialog.title')}>
            <Input
              value={title}
              maxLength={80}
              dir="auto"
              lang={locale}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
            />
          </FormField>
          <FormField label={t('onlineStore.menus.dialog.linkType')}>
            <Select
              value={type}
              onValueChange={(value) => {
                setType(value as LinkType);
                setTargetId('');
                setProductTitle(null);
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LINK_TYPES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {t(`onlineStore.menus.link.${option}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          {(type === 'collection' || type === 'page') && (
            <FormField label={t(`onlineStore.menus.link.${type}`)}>
              <Select value={targetId} onValueChange={setTargetId}>
                <SelectTrigger>
                  <SelectValue placeholder={t('onlineStore.menus.dialog.choose')} />
                </SelectTrigger>
                <SelectContent>
                  {type === 'collection'
                    ? (collections.data ?? []).map((collection) => (
                        <SelectItem key={collection.id} value={collection.id}>
                          {collection.title}
                        </SelectItem>
                      ))
                    : (pages.data ?? []).map((page) => (
                        <SelectItem key={page.id} value={page.id}>
                          {readPageTitle(page, locale, defaultLanguage) || page.handle}
                        </SelectItem>
                      ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
          {type === 'product' && (
            <div className="flex flex-col gap-2">
              <FormField label={t('onlineStore.menus.dialog.productSearch')}>
                <Input
                  type="search"
                  value={search}
                  dir="auto"
                  onChange={(event) => {
                    setSearch(event.target.value);
                  }}
                />
              </FormField>
              {productTitle && (
                <p className="text-body-small">
                  <bdi>{productTitle}</bdi>
                </p>
              )}
              {query.length > 0 && products.data && (
                <ul
                  className="flex max-h-48 flex-col overflow-y-auto rounded-md border border-border"
                  aria-label={t('onlineStore.menus.dialog.productSearch')}
                >
                  {products.data.items.length === 0 ? (
                    <li className="p-2 text-body-small text-muted-foreground">
                      {t('onlineStore.menus.dialog.productNone')}
                    </li>
                  ) : (
                    products.data.items.map((product) => (
                      <li key={product.id}>
                        <button
                          type="button"
                          aria-pressed={product.id === targetId}
                          onClick={() => {
                            setTargetId(product.id);
                            setProductTitle(product.title);
                            setSearch('');
                          }}
                          className="w-full px-3 py-2 text-start text-body-default outline-none hover:bg-accent focus-visible:bg-accent aria-pressed:bg-accent"
                        >
                          <bdi>{product.title}</bdi>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              )}
            </div>
          )}
          {type === 'url' && (
            <FormField
              label={t('onlineStore.menus.dialog.url')}
              helper={t('onlineStore.menus.dialog.urlHelp')}
              error={urlInvalid ? t('onlineStore.menus.error.url') : undefined}
            >
              <Input
                value={url}
                dir="ltr"
                maxLength={2048}
                onChange={(event) => {
                  setUrl(event.target.value);
                }}
              />
            </FormField>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
