/**
 * The feature pages' setup (P5-13, screens 187–193): what the messages cannot say, namely
 * each card's icon and the page each card leads to. The texts are in `messages/`, under
 * `site.features.*` (the overview) and `site.feature.<page>.*` (each page).
 * @module site
 */
import type { IconName } from '@zkzok/ui';
import { hasSiteMessage } from './site-messages.ts';
import type { FeaturePageKey, SitePageKey } from './site-routes.ts';

/** A card that may lead to a page; `null` for a feature without its own page yet. */
export interface FeatureCard {
  readonly icon: IconName;
  readonly page: SitePageKey | null;
}

/** The overview's categories (187), each with four features, as the design orders them. */
export const FEATURE_CATEGORIES: readonly {
  readonly key: 'sell' | 'operate' | 'grow' | 'build';
  readonly items: readonly FeatureCard[];
}[] = [
  {
    key: 'sell',
    items: [
      { icon: 'store', page: null },
      { icon: 'monitor', page: 'pos' },
      { icon: 'card', page: 'payments' },
      { icon: 'msg', page: null },
    ],
  },
  {
    key: 'operate',
    items: [
      { icon: 'blocks', page: 'multiStore' },
      { icon: 'warehouse', page: null },
      { icon: 'truck', page: 'shipping' },
      { icon: 'users', page: null },
    ],
  },
  {
    key: 'grow',
    items: [
      { icon: 'chart', page: 'analytics' },
      { icon: 'percent', page: null },
      { icon: 'sparkles', page: 'ai' },
      { icon: 'globe', page: null },
    ],
  },
  {
    key: 'build',
    items: [
      { icon: 'layout', page: null },
      { icon: 'palette', page: null },
      { icon: 'webhook', page: null },
      { icon: 'shield', page: 'security' },
    ],
  },
];

/** A feature page's icons and links (188–193). */
export interface FeaturePageSetup {
  /** The three benefits' icons. */
  readonly benefitIcons: readonly [IconName, IconName, IconName];
  /** The three related features' pages. */
  readonly related: readonly [SitePageKey | null, SitePageKey | null, SitePageKey | null];
  /** Where the first split's link leads, when it has one. */
  readonly splitLink?: SitePageKey;
}

/** Each feature page's setup. */
export const FEATURE_PAGE_SETUPS: Readonly<Record<FeaturePageKey, FeaturePageSetup>> = {
  multiStore: {
    benefitIcons: ['copy', 'warehouse', 'chart'],
    related: [null, null, 'analytics'],
    splitLink: 'pricing',
  },
  payments: {
    benefitIcons: ['dollar', 'shield', 'languages'],
    related: ['shipping', 'security', 'analytics'],
  },
  shipping: { benefitIcons: ['tag', 'pin', 'msg'], related: ['payments', null, 'multiStore'] },
  ai: { benefitIcons: ['msg', 'pencil', 'lock'], related: ['analytics', null, null] },
  pos: { benefitIcons: ['card', 'refresh', 'key'], related: [null, 'payments', 'analytics'] },
  analytics: { benefitIcons: ['chart', 'sliders', 'mail'], related: ['ai', 'multiStore', null] },
};

/**
 * Lists a split section's card rows, as many as the messages have (`row1`, `row2`, …).
 *
 * @param page - The feature page.
 * @param split - The split section, 1 or 2.
 * @returns The rows' numbers, from 1.
 * @see hasSiteMessage - how a row is found.
 */
export function listFeatureRows(page: FeaturePageKey, split: 1 | 2): number[] {
  const rows: number[] = [];
  while (
    hasSiteMessage(`site.feature.${page}.split${String(split)}.row${String(rows.length + 1)}.name`)
  ) {
    rows.push(rows.length + 1);
  }
  return rows;
}
