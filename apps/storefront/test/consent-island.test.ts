// @vitest-environment jsdom
// The consent island in a browser-like document (docs/tasks/P3-06e-trackers-consent.md,
// ADR-0024): nothing loads before a choice; rejecting loads nothing; a category's trackers
// load only once agreed to, from their own hosts; the choice is kept in its cookie, and the
// footer's link reopens the banner with the current choice.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const BANNER = `
<consent-banner hidden data-trackers='[{"provider":"ga4","id":"G-8XK2PQ4LMN"},{"provider":"meta","id":"441023567890123"},{"provider":"tiktok","id":"bad id"}]'>
  <section class="consent">
    <fieldset class="consent__choices" hidden>
      <input type="checkbox" name="consent" value="analytics">
      <input type="checkbox" name="consent" value="marketing">
      <button type="button" data-consent="save">Save</button>
    </fieldset>
    <button type="button" data-consent="customize">Customize</button>
    <button type="button" data-consent="reject">Reject</button>
    <button type="button" data-consent="accept">Accept</button>
  </section>
</consent-banner>
<button type="button" data-consent-open>Cookie preferences</button>`;

beforeAll(async () => {
  await import('../themes/default/islands/consent-banner.ts');
});

beforeEach(() => {
  document.cookie = 'consent=; Max-Age=0; Path=/';
  for (const name of ['dataLayer', 'gtag', 'fbq', '_fbq']) {
    Reflect.deleteProperty(window, name);
  }
});

afterEach(() => {
  document.body.replaceChildren();
  for (const script of document.head.querySelectorAll('script')) script.remove();
});

/**
 * Places the banner in the document, as the Worker renders it.
 *
 * @returns The banner.
 */
function placeBanner(): HTMLElement {
  const template = document.createElement('template');
  template.innerHTML = BANNER;
  document.body.append(template.content);
  const banner = document.querySelector<HTMLElement>('consent-banner');
  if (!banner) throw new Error('missing banner');
  return banner;
}

/**
 * Lists the tracker scripts added to the page.
 *
 * @returns Their addresses.
 */
function listTrackerScripts(): string[] {
  return [...document.head.querySelectorAll('script')].map((script) => script.src);
}

/**
 * Clicks a button of the banner.
 *
 * @param action - Its `data-consent` value.
 */
function clickConsent(action: string): void {
  document.querySelector<HTMLElement>(`[data-consent="${action}"]`)?.click();
}

describe('<consent-banner>', () => {
  it('shows itself and loads nothing before a choice; rejecting loads nothing', () => {
    const banner = placeBanner();
    expect(banner.hidden).toBe(false);
    expect(listTrackerScripts()).toEqual([]);
    clickConsent('reject');
    expect(banner.hidden).toBe(true);
    expect(document.cookie).toContain('consent=a0.m0');
    expect(listTrackerScripts()).toEqual([]);
    expect(Reflect.get(window, 'dataLayer')).toBeUndefined();
  });

  it('loads only the agreed category’s trackers, never one with a malformed id', () => {
    placeBanner();
    clickConsent('customize');
    const analytics = document.querySelector<HTMLInputElement>('input[value="analytics"]');
    if (!analytics) throw new Error('missing switch');
    analytics.checked = true;
    clickConsent('save');
    expect(document.cookie).toContain('consent=a1.m0');
    expect(listTrackerScripts()).toEqual([
      'https://www.googletagmanager.com/gtag/js?id=G-8XK2PQ4LMN',
    ]);
    expect(Reflect.get(window, 'dataLayer')).toHaveLength(2);
    expect(Reflect.get(window, 'fbq')).toBeUndefined();
  });

  it('follows an earlier choice without asking, and reopens from the footer with it', () => {
    document.cookie = 'consent=a1.m1; Path=/';
    const banner = placeBanner();
    expect(banner.hidden).toBe(true);
    expect(listTrackerScripts()).toEqual([
      'https://www.googletagmanager.com/gtag/js?id=G-8XK2PQ4LMN',
      'https://connect.facebook.net/en_US/fbevents.js',
    ]);
    const queue = Reflect.get(window, 'fbq') as { queue: unknown[] };
    expect(queue.queue).toEqual([
      ['init', '441023567890123'],
      ['track', 'PageView'],
    ]);
    document.querySelector<HTMLElement>('[data-consent-open]')?.click();
    expect(banner.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('.consent__choices')?.hidden).toBe(false);
    expect(document.querySelector<HTMLInputElement>('input[value="marketing"]')?.checked).toBe(
      true,
    );
  });
});
