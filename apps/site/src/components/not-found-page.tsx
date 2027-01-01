/**
 * Screen 212, the site's 404 page (P5-13): the code, a message and the pages the visitor may
 * want. The design's site search is left out: the site has no search yet.
 * @module site
 */
import { Icon } from '@zkzok/ui';
import { buildSitePath, isSitePage } from '../lib/site-routes.ts';
import { useSite, useSiteText } from './site-context.tsx';
import { SITE_COLUMN, SitePageLink } from './site-shell.tsx';

/** The link classes of the suggestions. */
const SUGGESTION_CLASSES = 'inline-flex items-center gap-1.5 text-label-default text-brand';

/**
 * Screen 212.
 *
 * @returns The page's content.
 */
export function SiteNotFoundPage(): React.JSX.Element {
  const { route, appUrl } = useSite();
  const { t } = useSiteText();
  return (
    <section className={`${SITE_COLUMN} flex flex-col items-center gap-5 py-32 text-center`}>
      <p className="text-display-large text-brand">{t('site.notFound.code')}</p>
      <h1 className="text-display-medium">{t('site.notFound.title')}</h1>
      <p className="text-body-large text-muted-foreground">{t('site.notFound.body')}</p>
      <nav aria-label={t('site.notFound.links')}>
        <ul className="flex flex-wrap justify-center gap-6">
          <li>
            <a href={buildSitePath(route.locale, 'home')} className={SUGGESTION_CLASSES}>
              {t('site.notFound.home')}
              <Icon name="arrowR" size={14} />
            </a>
          </li>
          {isSitePage('pricing') && (
            <li>
              <SitePageLink page="pricing" className={SUGGESTION_CLASSES} />
            </li>
          )}
          <li>
            <a href={`${appUrl}/sign-in`} className={SUGGESTION_CLASSES}>
              {t('site.nav.signIn')}
              <Icon name="arrowR" size={14} />
            </a>
          </li>
        </ul>
      </nav>
    </section>
  );
}
