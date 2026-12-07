/**
 * Light and dark themes: `data-theme` on `<html>` switches the design tokens (P0-09).
 * @module ui
 */

/** The two colour themes of the design system. */
export type ColorTheme = 'light' | 'dark';

/**
 * Applies a colour theme by setting `data-theme`, which switches every token in tokens.css.
 *
 * @param theme - The theme.
 * @param root - Element to update; defaults to `<html>`.
 * @returns Nothing.
 */
export function applyColorTheme(
  theme: ColorTheme,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset['theme'] = theme;
}

/**
 * Reads the system's preferred theme (`prefers-color-scheme`); light where it cannot be
 * read (no `matchMedia`, as on a server or in jsdom).
 *
 * @param queryMedia - `matchMedia`, replaceable in tests.
 * @returns `dark` when the system prefers dark, otherwise `light`.
 */
export function readPreferredColorTheme(
  queryMedia: ((query: string) => { matches: boolean }) | undefined = globalThis.matchMedia,
): ColorTheme {
  if (typeof queryMedia !== 'function') return 'light';
  return queryMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
