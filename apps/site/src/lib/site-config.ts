/**
 * The platform site's build settings (P5-13): where the API and the merchant admin are, and
 * the site's own address for canonical links. Read once when the site is built.
 * @module site
 */

/** The build's settings. */
export interface SiteConfig {
  /** The API that serves the plans, e.g. `https://api.zkzok.com`. */
  readonly apiUrl: string;
  /** The merchant admin, where sign-up and sign-in live. */
  readonly appUrl: string;
  /** The site's own address. */
  readonly siteUrl: string;
}

/** The local defaults, as `pnpm dev` runs the apps. */
const LOCAL_CONFIG: SiteConfig = {
  apiUrl: 'http://127.0.0.1:3000',
  appUrl: 'http://localhost:4320',
  siteUrl: 'http://127.0.0.1:4350',
};

/**
 * Reads the settings from the environment (`SITE_API_URL`, `APP_URL`, `SITE_URL`), with the
 * local apps as defaults.
 *
 * @param env - The environment.
 * @returns The settings, without trailing slashes.
 * @throws Error when a setting is not an http(s) address.
 */
export function readSiteConfig(env: Readonly<Record<string, string | undefined>>): SiteConfig {
  const readUrl = (name: string, fallback: string) => {
    const value = env[name] ?? fallback;
    const url = URL.parse(value);
    if (!url || !['http:', 'https:'].includes(url.protocol)) {
      throw new Error(`${name} must be an http(s) address, got "${value}".`);
    }
    return value.replace(/\/+$/u, '');
  };
  return {
    apiUrl: readUrl('SITE_API_URL', LOCAL_CONFIG.apiUrl),
    appUrl: readUrl('APP_URL', LOCAL_CONFIG.appUrl),
    siteUrl: readUrl('SITE_URL', LOCAL_CONFIG.siteUrl),
  };
}
