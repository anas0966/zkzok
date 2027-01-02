/**
 * The topic pages' setup (P5-13, screens 194, 195, 202): what the messages cannot say, the
 * icons. The texts are under `site.topic.<page>.*`; each page has what its messages have
 * (figures, a quote, questions or a note), found with `hasSiteMessage`.
 * @module site
 */
import type { IconName } from '@zkzok/ui';
import { hasSiteMessage } from './site-messages.ts';
import type { TopicPageKey } from './site-routes.ts';

/** A topic page's icons: one per card at the top, one per grid item. */
export interface TopicPageSetup {
  readonly cardIcon: IconName;
  readonly gridIcons: readonly IconName[];
}

/** Each topic page's icons, as the design draws them. */
export const TOPIC_PAGE_SETUPS: Readonly<Record<TopicPageKey, TopicPageSetup>> = {
  fashion: {
    cardIcon: 'bag',
    gridIcons: ['tag', 'sparkles', 'refresh', 'image', 'msg', 'store'],
  },
  saudi: {
    cardIcon: 'store',
    gridIcons: ['card', 'receipt', 'truck', 'languages', 'clock', 'building'],
  },
  security: {
    cardIcon: 'shield',
    gridIcons: ['lock', 'key', 'users', 'file', 'globe', 'eye'],
  },
  enterprise: {
    cardIcon: 'building',
    gridIcons: ['blocks', 'key', 'file', 'webhook', 'globe', 'zap'],
  },
};

/**
 * Lists the numbered parts a topic page has (`card1`, `card2`, … or `faq1`, …), as many as
 * its messages hold.
 *
 * @param page - The topic page.
 * @param part - The part's name and the field that marks it, e.g. `card` and `name`.
 * @param part.name - The part's name.
 * @param part.field - The field every such part has.
 * @returns The parts' numbers, from 1.
 * @see hasSiteMessage - how a part is found.
 */
export function listTopicParts(
  page: TopicPageKey,
  part: { readonly name: 'card' | 'item' | 'stat' | 'faq'; readonly field: string },
): number[] {
  const numbers: number[] = [];
  while (
    hasSiteMessage(`site.topic.${page}.${part.name}${String(numbers.length + 1)}.${part.field}`)
  ) {
    numbers.push(numbers.length + 1);
  }
  return numbers;
}
