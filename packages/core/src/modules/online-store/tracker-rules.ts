/**
 * The trackers a store may turn on (P3-06e, ADR-0024): one table for the platform, the admin,
 * the Worker and the consent island. Each tracker has its consent category, the shape of its
 * id, the hosts its script talks to (the only ones the page policy adds), and its script's
 * address. No dependency here: the island bundles this file.
 * @module online-store
 */

/** The trackers a store may add. */
export const TRACKER_PROVIDERS = ['ga4', 'meta', 'tiktok', 'snapchat'] as const;

/** One of the trackers. */
export type TrackerProvider = (typeof TRACKER_PROVIDERS)[number];

/** Each tracker's product name, the same in every language (the activity log shows it). */
export const TRACKER_NAMES: Readonly<Record<TrackerProvider, string>> = {
  ga4: 'Google Analytics 4',
  meta: 'Meta Pixel',
  tiktok: 'TikTok Pixel',
  snapchat: 'Snapchat Pixel',
};

/** What a shopper agrees to: measuring visits, or advertising. */
export type ConsentCategory = 'analytics' | 'marketing';

/** The hosts a tracker's script loads from and sends to, by page policy directive. */
export interface TrackerSources {
  readonly script: readonly string[];
  readonly connect: readonly string[];
  readonly img: readonly string[];
}

/** What the platform knows about one tracker. */
interface TrackerDefinition {
  readonly category: ConsentCategory;
  /** The whole id, anchored. */
  readonly idPattern: RegExp;
  /** An id of the right shape, for the admin's hint. */
  readonly example: string;
  readonly sources: TrackerSources;
  /** The script's address for an id (already checked). */
  readonly scriptUrl: (id: string) => string;
}

/** The trackers, from each vendor's own documentation (reviewed with each upgrade). */
const TRACKERS: Readonly<Record<TrackerProvider, TrackerDefinition>> = {
  ga4: {
    category: 'analytics',
    idPattern: /^G-[A-Z0-9]{4,15}$/u,
    example: 'G-8XK2PQ4LMN',
    sources: {
      script: ['https://*.googletagmanager.com'],
      connect: [
        'https://*.google-analytics.com',
        'https://*.analytics.google.com',
        'https://*.googletagmanager.com',
      ],
      img: ['https://*.google-analytics.com', 'https://*.googletagmanager.com'],
    },
    scriptUrl: (id) => `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`,
  },
  meta: {
    category: 'marketing',
    idPattern: /^\d{10,20}$/u,
    example: '441023567890123',
    sources: {
      script: ['https://connect.facebook.net'],
      connect: ['https://www.facebook.com', 'https://connect.facebook.net'],
      img: ['https://www.facebook.com'],
    },
    scriptUrl: () => 'https://connect.facebook.net/en_US/fbevents.js',
  },
  tiktok: {
    category: 'marketing',
    idPattern: /^[A-Z0-9]{15,30}$/u,
    example: 'C4ABCDEFGH1234567890',
    sources: {
      script: ['https://analytics.tiktok.com'],
      connect: ['https://analytics.tiktok.com'],
      img: ['https://analytics.tiktok.com'],
    },
    scriptUrl: (id) =>
      `https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${encodeURIComponent(id)}&lib=ttq`,
  },
  snapchat: {
    category: 'marketing',
    idPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    example: '3c1f2a8e-5b7d-4e2f-9a10-6c8d4b2e7f31',
    sources: {
      script: ['https://sc-static.net'],
      connect: ['https://tr.snapchat.com', 'https://tr-shadow.snapchat.com'],
      img: ['https://tr.snapchat.com'],
    },
    scriptUrl: () => 'https://sc-static.net/scevent.min.js',
  },
};

/**
 * Tells whether a value names one of the trackers.
 *
 * @param value - Any value.
 * @returns Whether it is a tracker's name.
 */
export function isTrackerProvider(value: unknown): value is TrackerProvider {
  return (TRACKER_PROVIDERS as readonly unknown[]).includes(value);
}

/**
 * Checks a tracker's id against its shape (when saved, and again before a script is loaded).
 *
 * @param provider - The tracker.
 * @param id - The id the merchant typed.
 * @returns Whether it has the tracker's shape.
 */
export function isTrackerIdValid(provider: TrackerProvider, id: string): boolean {
  return TRACKERS[provider].idPattern.test(id);
}

/**
 * Reads a tracker's consent category.
 *
 * @param provider - The tracker.
 * @returns Analytics or marketing.
 */
export function readTrackerCategory(provider: TrackerProvider): ConsentCategory {
  return TRACKERS[provider].category;
}

/**
 * Reads an id of a tracker's shape, for the admin's hint.
 *
 * @param provider - The tracker.
 * @returns The example.
 */
export function readTrackerIdExample(provider: TrackerProvider): string {
  return TRACKERS[provider].example;
}

/**
 * Builds a tracker's script address, or nothing for an id of the wrong shape.
 *
 * @param provider - The tracker.
 * @param id - Its id.
 * @returns The address, or null.
 * @see isTrackerIdValid - the check.
 */
export function buildTrackerScriptUrl(provider: TrackerProvider, id: string): string | null {
  return isTrackerIdValid(provider, id) ? TRACKERS[provider].scriptUrl(id) : null;
}

/**
 * Lists the hosts some trackers need, by directive, each once: what the page policy adds.
 *
 * @param providers - The store's turned-on trackers.
 * @returns The hosts for `script-src`, `connect-src` and `img-src`.
 */
export function listTrackerSources(providers: readonly TrackerProvider[]): TrackerSources {
  const collect = (directive: keyof TrackerSources) => [
    ...new Set(providers.flatMap((provider) => TRACKERS[provider].sources[directive])),
  ];
  return { script: collect('script'), connect: collect('connect'), img: collect('img') };
}
