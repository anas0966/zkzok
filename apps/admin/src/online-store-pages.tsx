/**
 * The online store's screens in the admin (P3-06a): its header with "View store" and its
 * section links, and the themes screen (Figma 93): the theme in use with its version and
 * draft, "Customize" to the editor (19), and the theme library (the default theme only in
 * phase 3).
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { formatDate, formatLanguageName, formatList } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import { Badge, Button, Card, CardContent, Icon, Skeleton } from '@zkzok/ui';
import type { ReactNode } from 'react';
import { loadOnlineStoreCatalog, type OnlineStoreCatalog } from './messages.ts';
import {
  buildOnlineStoreQueryKey,
  fetchOnlineStoreContext,
  requestThemeDraft,
  type OnlineStoreContext,
} from './online-store-api.ts';
import { readStoreIdParam } from './store-route.ts';
import { SectionNav } from './section-nav.tsx';

/**
 * Gives the online store's screens their messages, loaded with their routes.
 *
 * @param props - The screen.
 * @param props.children - The screen.
 * @returns The scoped screen.
 * @see loadOnlineStoreCatalog - what it loads.
 */
export function OnlineStoreMessages({
  children,
}: {
  readonly children: ReactNode;
}): React.JSX.Element {
  return <I18nScope loadCatalog={loadOnlineStoreCatalog}>{children}</I18nScope>;
}

/** The store and whether the person may change its online store (the `onlineStore` area, P3-10). */
export interface OnlineStoreAccess {
  readonly store: OnlineStoreContext | null | undefined;
  readonly canEdit: boolean;
}

/**
 * Reads the store for the online store's screens, and the person's access to change it.
 *
 * @param storeId - The store.
 * @returns The store (undefined while loading) and whether they may edit.
 */
export function useOnlineStoreAccess(storeId: string): OnlineStoreAccess {
  const store = useQuery({
    queryKey: buildOnlineStoreQueryKey(storeId, 'store'),
    queryFn: () => fetchOnlineStoreContext(storeId),
  });
  const grant = store.data?.permissions.find((row) => row.area === 'onlineStore');
  return { store: store.data, canEdit: hasAccess(grant, 'edit') };
}

/**
 * The online store's header: its title, its address, "View store", and its sections (themes;
 * content pages since P3-06b; navigation menus since P3-06c).
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @param props.store - The store, once read.
 * @param props.action - The section's own button, if any.
 * @returns The header.
 */
export function OnlineStoreHeader({
  storeId,
  store,
  action,
}: {
  readonly storeId: string;
  readonly store: OnlineStoreContext | null | undefined;
  /** The section's own button (e.g. "Add page"), beside "View store". */
  readonly action?: ReactNode;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('onlineStore.title')}</h1>
          <p className="text-body-default text-muted-foreground">
            {store ? (
              t('onlineStore.subtitle', { address: store.address })
            ) : (
              <Skeleton className="h-4 w-56" />
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {store && (
            <Button variant="outline" icon="eye" asChild>
              <a href={store.storefrontUrl} target="_blank" rel="noopener">
                {t('onlineStore.viewStore')}
              </a>
            </Button>
          )}
          {action}
        </div>
      </header>
      <SectionNav
        label={t('onlineStore.nav.label')}
        storeId={storeId}
        items={[
          { to: '/s/$storeId/online-store', label: t('onlineStore.nav.themes'), exact: true },
          { to: '/s/$storeId/online-store/pages', label: t('onlineStore.nav.pages') },
          { to: '/s/$storeId/online-store/navigation', label: t('onlineStore.nav.navigation') },
          { to: '/s/$storeId/online-store/redirects', label: t('onlineStore.nav.redirects') },
          { to: '/s/$storeId/online-store/preferences', label: t('onlineStore.nav.preferences') },
          { to: '/s/$storeId/online-store/search', label: t('onlineStore.nav.search') },
        ]}
      />
    </>
  );
}

/**
 * The themes screen (Figma 93).
 *
 * @returns The page.
 */
export function ThemesPage(): React.JSX.Element {
  return (
    <OnlineStoreMessages>
      <ThemesScreen />
    </OnlineStoreMessages>
  );
}

/**
 * The themes screen's content.
 *
 * @returns The screen.
 */
function ThemesScreen(): React.JSX.Element {
  const { t, locale } = useI18n<OnlineStoreCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const { store } = useOnlineStoreAccess(storeId);
  const draft = useQuery({
    queryKey: buildOnlineStoreQueryKey(storeId, 'theme-draft'),
    queryFn: () => requestThemeDraft(storeId),
  });
  const languages = store
    ? formatList(
        locale,
        store.languages.map((language) => formatLanguageName(locale, language)),
      )
    : '';
  const facts: readonly (readonly [string, string])[] = [
    [t('onlineStore.themes.pages'), t('onlineStore.themes.pagesList')],
    [t('onlineStore.themes.languages'), languages],
  ];
  const customize = (
    <Button icon="palette" asChild>
      <Link to="/s/$storeId/online-store/themes/editor" params={{ storeId }}>
        {t('onlineStore.themes.customize')}
      </Link>
    </Button>
  );
  return (
    <section className="flex flex-col gap-5">
      <OnlineStoreHeader storeId={storeId} store={store} />
      <Card>
        <CardContent className="grid gap-6 p-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div
            className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-lg bg-muted text-muted-foreground"
            role="img"
            aria-label={t('onlineStore.themes.previewAlt')}
          >
            <Icon name="monitor" size={24} />
          </div>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-heading-h4">{t('onlineStore.themes.defaultName')}</h2>
              {draft.data?.publishedVersion !== null && draft.data !== undefined && (
                <Badge variant="success">{t('onlineStore.themes.live')}</Badge>
              )}
              {draft.data?.unpublishedChanges && (
                <Badge variant="warning">{t('onlineStore.themes.unpublished')}</Badge>
              )}
            </div>
            {draft.data ? (
              <p className="text-body-small text-muted-foreground">
                {draft.data.publishedVersion === null
                  ? t('onlineStore.themes.notPublished')
                  : t('onlineStore.themes.version', { version: draft.data.publishedVersion })}
                {' · '}
                {draft.data.updatedAt
                  ? t('onlineStore.themes.lastSaved', {
                      time: formatDate(locale, new Date(draft.data.updatedAt), {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }),
                    })
                  : t('onlineStore.themes.neverSaved')}
              </p>
            ) : (
              <Skeleton className="h-4 w-64" />
            )}
            <dl className="grid gap-2 text-body-small">
              {facts.map(([term, detail]) => (
                <div key={term} className="flex flex-wrap justify-between gap-2">
                  <dt className="text-muted-foreground">{term}</dt>
                  <dd>{detail}</dd>
                </div>
              ))}
            </dl>
            <div>{customize}</div>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col gap-4 p-6">
          <div className="flex flex-col gap-1">
            <h2 className="text-heading-h4">{t('onlineStore.themes.library')}</h2>
            <p className="text-body-small text-muted-foreground">
              {t('onlineStore.themes.libraryHint')}
            </p>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <li className="flex flex-col gap-3">
              <div className="flex aspect-[4/3] items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <Icon name="layout" size={24} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-label-default">{t('onlineStore.themes.defaultName')}</span>
                <Badge variant="outline">{t('onlineStore.themes.inUse')}</Badge>
              </div>
            </li>
          </ul>
        </CardContent>
      </Card>
    </section>
  );
}
