/**
 * Parts every apps screen shares (P5-02, P5-06): an app's icon and its texts. Kept apart so the
 * App Store, settings · payments (40) and a payment app's connect screen (25b) use them
 * without importing each other.
 * @module admin
 */
import { Avatar } from '@zkzok/ui';
import type { useI18n } from '@zkzok/i18n/react';
import type { AppsCatalog } from './messages.ts';

/** An app's text key: its summary on the cards, its description on its page. */
type AppTextKey = Extract<keyof AppsCatalog, `apps.app.${string}`>;

/**
 * Reads an app's text: the catalog's ids have their texts in the section's messages (checked
 * by the admin's tests for every app).
 *
 * @param t - The section's translator.
 * @param appId - The app.
 * @param part - `summary` or `about`.
 * @returns The text.
 */
export function readAppText(
  t: ReturnType<typeof useI18n<AppsCatalog>>['t'],
  appId: string,
  part: 'summary' | 'about',
): string {
  return t(`apps.app.${appId}.${part}` as AppTextKey);
}

/**
 * An app's icon: its first letter (the design's mark, in the design system's colours).
 *
 * @param props - The app's name.
 * @param props.name - The name.
 * @returns The icon.
 */
export function AppIcon({ name }: { readonly name: string }): React.JSX.Element {
  return <Avatar initials={name.slice(0, 1)} size="lg" />;
}
