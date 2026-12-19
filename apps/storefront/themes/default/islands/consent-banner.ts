/**
 * `<consent-banner>` (P3-06e, ADR-0024): asks the shopper about cookies when the store has
 * trackers, and loads only the trackers of the categories they agree to: analytics (GA4) and
 * marketing (Meta, TikTok, Snapchat). Nothing loads before a choice. The choice is kept in the
 * `consent` cookie for six months, and any `[data-consent-open]` button reopens the banner.
 * Without JavaScript the banner stays hidden and nothing loads.
 * @module storefront
 */
import {
  buildTrackerScriptUrl,
  isTrackerProvider,
  readTrackerCategory,
  type ConsentCategory,
  type TrackerProvider,
} from '@zkzok/core/online-store/trackers';

/** A tracker as the server lists it in `data-trackers`. */
interface ConsentTracker {
  readonly provider: TrackerProvider;
  readonly id: string;
  readonly category: ConsentCategory;
}

/** What the shopper agreed to. */
interface ConsentChoice {
  readonly analytics: boolean;
  readonly marketing: boolean;
}

/** The cookie that keeps the choice. */
const CONSENT_COOKIE = 'consent';

/** Six months, in seconds. */
const CONSENT_SECONDS = 15_552_000;

/** The choice's form in its cookie: `a1.m0`. */
const CHOICE_SHAPE = /^a([01])\.m([01])$/u;

/** A queue function as the vendors define it before their script arrives. */
type QueuedCall = ((...args: unknown[]) => void) & Record<string, unknown>;

/** The page's window, with the vendors' globals. */
const page = window as unknown as Record<string, unknown>;

/**
 * Reads the shopper's earlier choice from its cookie.
 *
 * @returns The choice, or null before any.
 */
function readConsentChoice(): ConsentChoice | null {
  const entry = document.cookie
    .split('; ')
    .find((cookie) => cookie.startsWith(`${CONSENT_COOKIE}=`));
  const match = CHOICE_SHAPE.exec(entry?.slice(CONSENT_COOKIE.length + 1) ?? '');
  return match ? { analytics: match[1] === '1', marketing: match[2] === '1' } : null;
}

/**
 * Keeps the choice in its cookie for six months, on this store's host only.
 *
 * @param choice - What the shopper agreed to.
 */
function writeConsentChoice(choice: ConsentChoice): void {
  const value = `a${choice.analytics ? '1' : '0'}.m${choice.marketing ? '1' : '0'}`;
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${value}; Path=/; Max-Age=${String(CONSENT_SECONDS)}; SameSite=Lax${secure}`;
}

/**
 * Reads the store's trackers from the banner's attribute, keeping only well-formed ones; each
 * tracker's category comes from the platform's table, not from the page.
 *
 * @param value - The attribute's JSON.
 * @returns The trackers.
 */
function readConsentTrackers(value: string | undefined): ConsentTracker[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry: unknown) => {
    const { provider, id } = (entry ?? {}) as Record<string, unknown>;
    return isTrackerProvider(provider) && typeof id === 'string'
      ? [{ provider, id, category: readTrackerCategory(provider) }]
      : [];
  });
}

/**
 * Builds a vendor's queue: calls made before its script arrives wait in `queue`, the way the
 * vendor's own snippet does (Meta's `fbq`, Snapchat's `snaptr`).
 *
 * @param name - The global's name.
 * @param handler - The method the vendor's script adds to take over the calls.
 * @returns The queue function.
 */
function createVendorQueue(name: string, handler: string): QueuedCall {
  const readExisting = page[name] as QueuedCall | undefined;
  if (readExisting) return readExisting;
  const queue: unknown[] = [];
  const sendToVendor = Object.assign(
    (...args: unknown[]) => {
      const handleByVendor = sendToVendor[handler] as ((...rest: unknown[]) => void) | undefined;
      if (handleByVendor) handleByVendor(...args);
      else queue.push(args);
    },
    { queue },
    // The vendor's script adds its own fields to the queue, so it is read as a record.
  ) as unknown as QueuedCall;
  page[name] = sendToVendor;
  return sendToVendor;
}

/**
 * Starts one tracker: its queue as its vendor defines it, then its script from its own host
 * (the id checked again before it goes into the address), and a page view.
 *
 * @param tracker - The tracker.
 */
function startTracker(tracker: ConsentTracker): void {
  const src = buildTrackerScriptUrl(tracker.provider, tracker.id);
  if (!src) return;
  if (tracker.provider === 'ga4') {
    const layer = (page['dataLayer'] ??= []) as unknown[];
    // gtag.js reads `arguments` objects from its queue, not arrays.
    page['gtag'] = function sendToGtag() {
      // eslint-disable-next-line prefer-rest-params -- gtag.js requires the arguments object
      layer.push(arguments);
    };
    const sendToGtag = page['gtag'] as (...args: unknown[]) => void;
    sendToGtag('js', new Date());
    sendToGtag('config', tracker.id);
  } else if (tracker.provider === 'meta') {
    const sendToMeta = createVendorQueue('fbq', 'callMethod');
    Object.assign(sendToMeta, { push: sendToMeta, loaded: true, version: '2.0' });
    page['_fbq'] ??= sendToMeta;
    sendToMeta('init', tracker.id);
    sendToMeta('track', 'PageView');
  } else if (tracker.provider === 'snapchat') {
    const sendToSnapchat = createVendorQueue('snaptr', 'handleRequest');
    sendToSnapchat('init', tracker.id);
    sendToSnapchat('track', 'PAGE_VIEW');
  } else {
    startTikTokQueue(tracker.id, src);
  }
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  document.head.append(script);
}

/**
 * Builds TikTok's queue as its own snippet does: each method pushes its call until the
 * script arrives, and the pixel's settings wait under its id.
 *
 * @param id - The pixel's id.
 * @param src - Its script's address.
 */
function startTikTokQueue(id: string, src: string): void {
  page['TiktokAnalyticsObject'] = 'ttq';
  const ttq = (page['ttq'] ??= []) as unknown[] & Record<string, unknown>;
  for (const method of ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once']) {
    ttq[method] = (...args: unknown[]) => {
      ttq.push([method, ...args]);
    };
  }
  ttq['_i'] = { [id]: Object.assign([], { _u: src.split('?')[0] }) };
  ttq['_t'] = { [id]: Date.now() };
  ttq['_o'] = { [id]: {} };
  (ttq['page'] as () => void)();
}

/** The banner: the choice, and the trackers it allows. */
class ConsentBanner extends HTMLElement {
  /** The trackers already started on this page. */
  private readonly started = new Set<TrackerProvider>();

  /** Loads what an earlier choice allows, or shows the banner; wires its buttons. */
  connectedCallback(): void {
    const trackers = readConsentTrackers(this.dataset['trackers']);
    if (trackers.length === 0) return;
    const choice = readConsentChoice();
    if (choice) this.startAllowedTrackers(trackers, choice);
    else this.hidden = false;
    this.addEventListener('click', (event) => {
      const action = (event.target as HTMLElement).closest<HTMLElement>('[data-consent]')?.dataset[
        'consent'
      ];
      if (action === 'customize') this.toggleChoices(true);
      else if (action) this.saveChoice(trackers, action);
    });
    document.addEventListener('click', (event) => {
      if (!(event.target as HTMLElement).closest('[data-consent-open]')) return;
      this.toggleChoices(true);
      this.hidden = false;
      this.querySelector<HTMLElement>('[data-consent="save"]')?.focus();
    });
  }

  /**
   * Shows or hides the category switches, set to the current choice.
   *
   * @param open - Whether to show them.
   */
  private toggleChoices(open: boolean): void {
    const choice = readConsentChoice();
    for (const box of this.querySelectorAll<HTMLInputElement>('input[name="consent"]')) {
      box.checked = choice ? choice[box.value as ConsentCategory] : false;
    }
    const panel = this.querySelector<HTMLElement>('.consent__choices');
    if (panel) panel.hidden = !open;
  }

  /**
   * Keeps the shopper's answer and starts what it allows; taking consent back reloads the
   * page, so trackers already running stop.
   *
   * @param trackers - The store's trackers.
   * @param action - Accept all, reject all, or save the switches.
   */
  private saveChoice(trackers: readonly ConsentTracker[], action: string): void {
    const readBox = (category: ConsentCategory) =>
      this.querySelector<HTMLInputElement>(`input[name="consent"][value="${category}"]`)
        ?.checked === true;
    const all = action === 'accept';
    const choice: ConsentChoice =
      action === 'save'
        ? { analytics: readBox('analytics'), marketing: readBox('marketing') }
        : { analytics: all, marketing: all };
    const before = readConsentChoice();
    writeConsentChoice(choice);
    this.hidden = true;
    if ((before?.analytics && !choice.analytics) || (before?.marketing && !choice.marketing)) {
      location.reload();
      return;
    }
    this.startAllowedTrackers(trackers, choice);
  }

  /**
   * Starts each tracker whose category the shopper allows, once per page.
   *
   * @param trackers - The store's trackers.
   * @param choice - What the shopper agreed to.
   */
  private startAllowedTrackers(trackers: readonly ConsentTracker[], choice: ConsentChoice): void {
    for (const tracker of trackers) {
      if (!choice[tracker.category] || this.started.has(tracker.provider)) continue;
      this.started.add(tracker.provider);
      startTracker(tracker);
    }
  }
}

customElements.define('consent-banner', ConsentBanner);
