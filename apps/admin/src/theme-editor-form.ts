/**
 * The theme editor's form (19, P3-06a): which sections it shows and their fields (with the
 * same lengths the platform accepts, P3-04b), and reading and writing the settings by path,
 * text by language, without changing the draft in place. No React here.
 * @module admin
 */
import type { IconName } from '@zkzok/ui';

/** A text in each of the store's languages. */
type LocalizedText = Readonly<Record<string, string>>;

/** The theme's settings as the editor holds them: the draft's JSON, edited by path. */
export type ThemeSettingsForm = Readonly<Record<string, unknown>>;

/** A step of a path into the settings: a key, or a position in a list. */
type SettingsPathStep = string | number;

/** The icons a store promise may show (the platform's `THEME_VALUE_ICONS`). */
export const THEME_VALUE_ICONS = ['truck', 'return', 'cash', 'lock'] as const;

/** The most promises a store shows. */
export const MAX_THEME_VALUES = 4;

/** A field of a section. */
export type ThemeEditorField =
  | {
      readonly kind: 'text' | 'textarea';
      readonly path: readonly SettingsPathStep[];
      readonly label: string;
      readonly max: number;
      /** Empty means the theme's own text, rather than nothing shown. */
      readonly fallback?: boolean;
    }
  | { readonly kind: 'image'; readonly path: readonly SettingsPathStep[] }
  | { readonly kind: 'collection'; readonly path: readonly SettingsPathStep[] }
  | { readonly kind: 'color'; readonly path: readonly SettingsPathStep[] }
  | { readonly kind: 'values' };

/** A section of the editor's list. */
export interface ThemeEditorSection {
  readonly id: 'announcement' | 'hero' | 'values' | 'featured' | 'story' | 'footer' | 'accent';
  readonly group: 'header' | 'template' | 'footer' | 'theme';
  readonly icon: IconName;
  readonly fields: readonly ThemeEditorField[];
}

/** The default theme's sections, in the page's order. */
export const THEME_EDITOR_SECTIONS: readonly ThemeEditorSection[] = [
  {
    id: 'announcement',
    group: 'header',
    icon: 'msg',
    fields: [{ kind: 'text', path: ['announcement', 'text'], label: 'text', max: 120 }],
  },
  {
    id: 'hero',
    group: 'template',
    icon: 'image',
    fields: [
      { kind: 'text', path: ['hero', 'heading'], label: 'heading', max: 80, fallback: true },
      {
        kind: 'textarea',
        path: ['hero', 'subheading'],
        label: 'subheading',
        max: 200,
        fallback: true,
      },
      { kind: 'text', path: ['hero', 'button'], label: 'button', max: 30, fallback: true },
      { kind: 'image', path: ['hero', 'imageId'] },
    ],
  },
  { id: 'values', group: 'template', icon: 'truck', fields: [{ kind: 'values' }] },
  {
    id: 'featured',
    group: 'template',
    icon: 'star',
    fields: [
      { kind: 'text', path: ['featured', 'heading'], label: 'heading', max: 60, fallback: true },
      { kind: 'collection', path: ['featured', 'collection'] },
    ],
  },
  {
    id: 'story',
    group: 'template',
    icon: 'file',
    fields: [
      { kind: 'text', path: ['story', 'eyebrow'], label: 'eyebrow', max: 30 },
      { kind: 'text', path: ['story', 'heading'], label: 'heading', max: 80 },
      { kind: 'textarea', path: ['story', 'text'], label: 'body', max: 600 },
      { kind: 'image', path: ['story', 'imageId'] },
    ],
  },
  {
    id: 'footer',
    group: 'footer',
    icon: 'layout',
    fields: [{ kind: 'textarea', path: ['footer', 'about'], label: 'about', max: 200 }],
  },
  { id: 'accent', group: 'theme', icon: 'palette', fields: [{ kind: 'color', path: ['accent'] }] },
];

/**
 * Tells whether a value is a plain object (not a list).
 *
 * @param value - The value.
 * @returns Whether it is.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads the draft's settings as the form starts from: an object, or empty.
 *
 * @param settings - The draft's settings (JSON from the API).
 * @returns The form.
 */
export function readThemeSettingsForm(settings: unknown): ThemeSettingsForm {
  return isRecord(settings) ? settings : {};
}

/**
 * Reads a value at a path.
 *
 * @param form - The settings.
 * @param path - The path.
 * @returns The value, or undefined.
 */
export function readSettingsValue(
  form: ThemeSettingsForm,
  path: readonly SettingsPathStep[],
): unknown {
  let value: unknown = form;
  for (const step of path) {
    if (typeof step === 'number')
      value = Array.isArray(value) ? (value as unknown[])[step] : undefined;
    else value = isRecord(value) ? value[step] : undefined;
  }
  return value;
}

/**
 * Tells whether a value says nothing: unset, empty text, an empty object or list.
 *
 * @param value - The value.
 * @returns Whether it is empty.
 */
function isEmptySetting(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  return isRecord(value) && Object.keys(value).length === 0;
}

/**
 * Writes a value at a path, returning new settings (the old are not changed). An empty value
 * removes the key, and objects left empty go too, so the draft keeps only what was set.
 *
 * @param form - The settings.
 * @param path - The path.
 * @param value - The value, or undefined to remove it.
 * @returns The new settings.
 */
export function writeSettingsValue(
  form: ThemeSettingsForm,
  path: readonly SettingsPathStep[],
  value: unknown,
): ThemeSettingsForm {
  const write = (current: unknown, steps: readonly SettingsPathStep[]): unknown => {
    const [step, ...rest] = steps;
    if (step === undefined) return isEmptySetting(value) ? undefined : value;
    if (typeof step === 'number') {
      const list = Array.isArray(current) ? [...(current as unknown[])] : [];
      list[step] = write(list[step], rest) ?? {};
      return list;
    }
    const next = write(isRecord(current) ? current[step] : undefined, rest);
    const record = Object.fromEntries(
      Object.entries(isRecord(current) ? current : {}).filter(([key]) => key !== step),
    );
    if (!isEmptySetting(next)) record[step] = next;
    return isEmptySetting(record) ? undefined : record;
  };
  return readThemeSettingsForm(write(form, path));
}

/**
 * Reads a text in one language.
 *
 * @param form - The settings.
 * @param path - The text's path.
 * @param locale - The language.
 * @returns The text, or `''`.
 */
export function readLocalizedText(
  form: ThemeSettingsForm,
  path: readonly SettingsPathStep[],
  locale: string,
): string {
  const text = readSettingsValue(form, path) as LocalizedText | undefined;
  return isRecord(text) && typeof text[locale] === 'string' ? text[locale] : '';
}

/**
 * Writes a text in one language, keeping the other languages'.
 *
 * @param form - The settings.
 * @param path - The text's path.
 * @param locale - The language.
 * @param text - The text (`''` removes it).
 * @returns The new settings.
 */
export function writeLocalizedText(
  form: ThemeSettingsForm,
  path: readonly SettingsPathStep[],
  locale: string,
  text: string,
): ThemeSettingsForm {
  return writeSettingsValue(form, [...path, locale], text);
}

/**
 * Lists the store promises the settings hold.
 *
 * @param form - The settings.
 * @returns The promises (each has at least its icon).
 */
export function listThemeValues(
  form: ThemeSettingsForm,
): readonly Readonly<Record<string, unknown>>[] {
  const values = readSettingsValue(form, ['values']);
  return Array.isArray(values) ? (values as unknown[]).filter(isRecord) : [];
}

/**
 * Adds a promise with the first icon, up to the most a store shows.
 *
 * @param form - The settings.
 * @returns The new settings.
 */
export function addThemeValue(form: ThemeSettingsForm): ThemeSettingsForm {
  const values = listThemeValues(form);
  if (values.length >= MAX_THEME_VALUES) return form;
  return writeSettingsValue(form, ['values'], [...values, { icon: THEME_VALUE_ICONS[0] }]);
}

/**
 * Removes a promise.
 *
 * @param form - The settings.
 * @param index - Its position.
 * @returns The new settings.
 */
export function removeThemeValue(form: ThemeSettingsForm, index: number): ThemeSettingsForm {
  return writeSettingsValue(
    form,
    ['values'],
    listThemeValues(form).filter((_, position) => position !== index),
  );
}
