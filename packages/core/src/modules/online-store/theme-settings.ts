/**
 * The default theme's settings (P3-04b): what a merchant may set (texts in each of the
 * store's languages, images of their own, the button colour), how a stored value is read back,
 * and how it is shown in the shopper's language. No database here.
 * @module online-store
 */
import { calculateContrastRatio } from '@zkzok/design-tokens/contrast';
import { z } from 'zod';
import { parseServiceInput, ServiceError } from '../../errors.ts';
import { STOREFRONT_LANGUAGES, type StorefrontLanguage } from '../stores/index.ts';
import type { StorefrontImage } from './rules.ts';

/** Why a theme request was refused. */
export type ThemeErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED';

/** A refused theme request. */
export class ThemeError extends ServiceError<ThemeErrorCode> {}

/**
 * Picks a text in the shopper's language, or the store's when that one is missing. An empty
 * text counts as missing, so it falls back like an absent one.
 *
 * @param text - The text by language.
 * @param locale - The shopper's language.
 * @param defaultLocale - The store's language.
 * @returns The text, or null when neither language has one.
 * @see translateThemeSettings - the theme's texts.
 * @see translateContentPage - a content page's texts (P3-06b).
 */
export function chooseLocalizedText(
  text: Partial<Record<string, string | undefined>> | undefined,
  locale: string,
  defaultLocale: string,
): string | null {
  return (
    [text?.[locale], text?.[defaultLocale]].find((entry) => entry !== undefined && entry !== '') ??
    null
  );
}

/**
 * A text in any of the store's languages, each optional and limited in length.
 *
 * @param max - The longest text.
 * @returns The schema.
 */
function createLocalizedText(max: number) {
  return z.strictObject(
    Object.fromEntries(
      STOREFRONT_LANGUAGES.map((language) => [language, z.string().trim().max(max).optional()]),
    ) as Record<StorefrontLanguage, z.ZodOptional<z.ZodString>>,
  );
}

/** The icons a value (delivery, returns…) may show. */
export const THEME_VALUE_ICONS = ['truck', 'return', 'cash', 'lock'] as const;

/** A colour as `#rrggbb` (lower case once read); anything else could inject CSS. */
const HEX_COLOR = z
  .string()
  .regex(/^#[0-9a-f]{6}$/iu)
  .transform((value) => value.toLowerCase());

/** Each setting, on its own, so a stored value is read key by key. */
const THEME_SETTING_FIELDS = {
  accent: HEX_COLOR,
  announcement: z.strictObject({ text: createLocalizedText(120) }),
  hero: z.strictObject({
    heading: createLocalizedText(80).optional(),
    subheading: createLocalizedText(200).optional(),
    button: createLocalizedText(30).optional(),
    imageId: z.uuid().optional(),
  }),
  values: z
    .array(
      z.strictObject({
        icon: z.enum(THEME_VALUE_ICONS),
        title: createLocalizedText(40).optional(),
        text: createLocalizedText(80).optional(),
      }),
    )
    .max(4),
  story: z.strictObject({
    eyebrow: createLocalizedText(30).optional(),
    heading: createLocalizedText(80).optional(),
    text: createLocalizedText(600).optional(),
    imageId: z.uuid().optional(),
  }),
  featured: z.strictObject({
    heading: createLocalizedText(60).optional(),
    collection: z.string().trim().min(1).max(255).optional(),
  }),
  footer: z.strictObject({ about: createLocalizedText(200).optional() }),
} as const;

/** Everything a merchant may set; every key is optional. */
const THEME_SETTINGS = z.strictObject(
  Object.fromEntries(
    Object.entries(THEME_SETTING_FIELDS).map(([key, schema]) => [key, schema.optional()]),
  ) as {
    [K in keyof typeof THEME_SETTING_FIELDS]: z.ZodOptional<(typeof THEME_SETTING_FIELDS)[K]>;
  },
);

/** The theme's settings as saved. */
export type ThemeSettings = z.output<typeof THEME_SETTINGS>;

/** The settings as a client sends them. */
export type ThemeSettingsInput = z.input<typeof THEME_SETTINGS>;

/**
 * Validates settings a merchant saves.
 *
 * @param input - What was sent.
 * @returns The settings, trimmed and colours in lower case.
 * @throws ThemeError `VALIDATION` naming the field (`hero.heading.ar`).
 */
export function parseThemeSettings(input: unknown): ThemeSettings {
  return parseServiceInput(THEME_SETTINGS, input, (field) => new ThemeError('VALIDATION', field));
}

/**
 * Reads settings stored earlier, key by key: a key that no longer fits the schema (it
 * changed since) is dropped, so a store never breaks over an old value.
 *
 * @param value - The stored JSON.
 * @returns The settings still valid.
 */
export function readStoredThemeSettings(value: unknown): ThemeSettings {
  if (typeof value !== 'object' || value === null) return {};
  const stored = value as Record<string, unknown>;
  const settings: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(THEME_SETTING_FIELDS)) {
    const parsed = schema.safeParse(stored[key]);
    if (parsed.success) settings[key] = parsed.data;
  }
  return settings;
}

/**
 * Lists the images settings use, so they can be checked as the store's own and opened to the
 * public with the published version.
 *
 * @param settings - The settings.
 * @returns The image ids, each once.
 */
export function listThemeSettingsMedia(settings: ThemeSettings): string[] {
  return [
    ...new Set(
      [settings.hero?.imageId, settings.story?.imageId].filter((id): id is string => Boolean(id)),
    ),
  ];
}

/** Light or dark text on the button colour. */
export type AccentForeground = 'light' | 'dark';

/**
 * Chooses the text colour on a button colour: whichever of white or black contrasts more.
 *
 * @param hex - The button colour, `#rrggbb`.
 * @returns `light` for white text, `dark` for black.
 * @see calculateContrastRatio - the WCAG ratio, shared with the design tokens' check.
 */
export function chooseAccentForeground(hex: string): AccentForeground {
  return calculateContrastRatio(hex, '#ffffff') >= calculateContrastRatio(hex, '#000000')
    ? 'light'
    : 'dark';
}

/** The settings in one language, as the theme shows them (null where nothing is set). */
export interface PublicThemeSettings {
  readonly accent: { readonly color: string; readonly foreground: AccentForeground } | null;
  readonly announcement: string | null;
  readonly hero: {
    readonly heading: string | null;
    readonly subheading: string | null;
    readonly button: string | null;
    readonly image: StorefrontImage | null;
  };
  readonly values: readonly {
    readonly icon: (typeof THEME_VALUE_ICONS)[number];
    readonly title: string | null;
    readonly text: string | null;
  }[];
  readonly story: {
    readonly eyebrow: string | null;
    readonly heading: string | null;
    readonly text: string | null;
    readonly image: StorefrontImage | null;
  } | null;
  readonly featured: { readonly heading: string | null; readonly collection: string | null };
  readonly footer: { readonly about: string | null };
}

/**
 * Shows settings in the shopper's language: each text in it, else in the store's language,
 * else nothing (the theme then uses its own text); images as their sources.
 *
 * @param settings - The published settings.
 * @param locale - The shopper's language.
 * @param defaultLocale - The store's language.
 * @param images - The settings' images that are ready, by id.
 * @returns The settings to render.
 * @see chooseAccentForeground - the text on the button colour.
 */
export function translateThemeSettings(
  settings: ThemeSettings,
  locale: StorefrontLanguage,
  defaultLocale: StorefrontLanguage,
  images: ReadonlyMap<string, StorefrontImage>,
): PublicThemeSettings {
  const readText = (text: Partial<Record<string, string | undefined>> | undefined) =>
    chooseLocalizedText(text, locale, defaultLocale);
  const readImage = (id: string | undefined) => (id ? (images.get(id) ?? null) : null);
  const { hero = {}, story, featured = {}, footer = {} } = settings;
  return {
    accent: settings.accent
      ? { color: settings.accent, foreground: chooseAccentForeground(settings.accent) }
      : null,
    announcement: readText(settings.announcement?.text),
    hero: {
      heading: readText(hero.heading),
      subheading: readText(hero.subheading),
      button: readText(hero.button),
      image: readImage(hero.imageId),
    },
    values: (settings.values ?? []).map((value) => ({
      icon: value.icon,
      title: readText(value.title),
      text: readText(value.text),
    })),
    story: story
      ? {
          eyebrow: readText(story.eyebrow),
          heading: readText(story.heading),
          text: readText(story.text),
          image: readImage(story.imageId),
        }
      : null,
    featured: { heading: readText(featured.heading), collection: featured.collection ?? null },
    footer: { about: readText(footer.about) },
  };
}
