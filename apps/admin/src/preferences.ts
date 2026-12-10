/**
 * The colour theme the person chose in this tab: one value shared by every switch that shows
 * it (the desktop header and the phone's "More" page, P1-11).
 * @module admin
 */
import { applyColorTheme, readPreferredColorTheme, type ColorTheme } from '@zkzok/ui';
import { useSyncExternalStore } from 'react';

/** The current theme; starts from the system preference that `main.tsx` applied. */
let currentTheme: ColorTheme | null = null;
const listeners = new Set<() => void>();

/**
 * Reads the current theme, from the system preference until someone changes it.
 *
 * @returns The theme.
 */
function readColorThemeChoice(): ColorTheme {
  currentTheme ??= readPreferredColorTheme();
  return currentTheme;
}

/**
 * Applies a theme to the page and tells every switch.
 *
 * @param theme - The new theme.
 * @returns Nothing.
 * @see applyColorTheme - sets it on the document.
 */
function chooseColorTheme(theme: ColorTheme): void {
  currentTheme = theme;
  applyColorTheme(theme);
  for (const notifyListener of listeners) notifyListener();
}

/**
 * Listens for theme changes (React's external-store contract).
 *
 * @param listener - Called after each change.
 * @returns The function that stops listening.
 */
function subscribeToColorTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The theme and a way to change it, kept in step across every switch.
 *
 * @returns `[theme, chooseColorTheme]`.
 * @see applyColorTheme - sets the chosen theme on the document.
 */
export function useColorThemeChoice(): readonly [ColorTheme, (theme: ColorTheme) => void] {
  const theme = useSyncExternalStore(subscribeToColorTheme, readColorThemeChoice);
  return [theme, chooseColorTheme];
}
