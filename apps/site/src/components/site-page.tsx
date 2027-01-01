/**
 * One page of the site as Astro builds it (P5-13): the provider, the frame and the page's
 * content, chosen by the route.
 * @module site
 */
import { SiteHomePage, type SitePicture } from './home-page.tsx';
import { SiteNotFoundPage } from './not-found-page.tsx';
import { SiteProvider, type SiteContextValue } from './site-context.tsx';
import { SiteShell } from './site-shell.tsx';

/** What a page needs beyond its route: the pictures Astro built. */
export interface SitePageProps extends SiteContextValue {
  /** The home page's hero picture in the page's language (the home page only). */
  readonly heroPicture?: SitePicture;
}

/**
 * Renders a site page (at build time only: no JavaScript reaches the browser).
 *
 * @param props - The route, the admin's address, the plans and the pictures.
 * @returns The page's body.
 * @throws Error when the home page has no hero picture.
 * @see SiteShell - the frame.
 */
export function SitePage({ heroPicture, ...value }: SitePageProps): React.JSX.Element {
  if (value.route.page === 'home' && !heroPicture) {
    throw new Error('The home page needs its hero picture.');
  }
  return (
    <SiteProvider value={value}>
      <SiteShell>
        {heroPicture ? <SiteHomePage picture={heroPicture} /> : <SiteNotFoundPage />}
      </SiteShell>
    </SiteProvider>
  );
}
