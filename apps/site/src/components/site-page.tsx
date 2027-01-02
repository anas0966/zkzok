/**
 * One page of the site as Astro builds it (P5-13): the provider, the frame and the page's
 * content, chosen by the route.
 * @module site
 */
import { isFeaturePage, isTopicPage } from '../lib/site-routes.ts';
import { SiteFeaturePage, SiteFeaturesPage } from './feature-pages.tsx';
import { SiteHomePage, type SitePicture } from './home-page.tsx';
import { SiteNotFoundPage } from './not-found-page.tsx';
import { SitePricingPage } from './pricing-page.tsx';
import { SiteContactPage, SiteContactThanksPage } from './sales-pages.tsx';
import { SiteProvider, useSite, type SiteContextValue } from './site-context.tsx';
import { SiteShell } from './site-shell.tsx';
import { SiteTermsPage, SiteTopicPage } from './topic-pages.tsx';

/** What a page needs beyond its route: the pictures Astro built. */
export interface SitePageProps extends SiteContextValue {
  /** The page's main picture in its language: the home page's hero or a feature's shot. */
  readonly picture?: SitePicture;
}

/**
 * Chooses the page's content by its route.
 *
 * @param props - The page's picture.
 * @param props.picture - The hero or product shot, when the page has one.
 * @returns The content.
 * @throws Error when the home page has no hero picture.
 */
function SitePageContent({ picture }: { readonly picture?: SitePicture }): React.JSX.Element {
  const { route } = useSite();
  const { page } = route;
  if (page === 'home') {
    if (!picture) throw new Error('The home page needs its hero picture.');
    return <SiteHomePage picture={picture} />;
  }
  if (page === 'pricing') return <SitePricingPage />;
  if (page === 'features') return <SiteFeaturesPage />;
  if (isFeaturePage(page)) {
    return <SiteFeaturePage page={page} {...(picture ? { shot: picture } : {})} />;
  }
  if (isTopicPage(page)) return <SiteTopicPage page={page} />;
  if (page === 'terms') return <SiteTermsPage />;
  if (page === 'contact') return <SiteContactPage />;
  if (page === 'contactThanks') return <SiteContactThanksPage />;
  return <SiteNotFoundPage />;
}

/**
 * Renders a site page (at build time only: no JavaScript reaches the browser).
 *
 * @param props - The route, the admin's address, the plans and the page's picture.
 * @returns The page's body.
 * @see SiteShell - the frame.
 */
export function SitePage({ picture, ...value }: SitePageProps): React.JSX.Element {
  return (
    <SiteProvider value={value}>
      <SiteShell>
        <SitePageContent {...(picture ? { picture } : {})} />
      </SiteShell>
    </SiteProvider>
  );
}
