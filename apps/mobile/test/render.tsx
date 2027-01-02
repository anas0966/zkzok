/**
 * Renders a screen or component inside the app's providers for a language and scheme.
 * @module mobile
 */
import type { SupportedLocale } from '@zkzok/i18n/locales';
import { render, type RenderResult } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppProviders } from '../src/components/app-providers.tsx';
import type { ColorScheme } from '../src/theme/theme.tsx';

/** Each language and scheme pair the tests cover, as the web's matrix does. */
export const MATRIX: readonly (readonly [SupportedLocale, ColorScheme])[] = [
  ['en', 'light'],
  ['ar', 'dark'],
];

/**
 * Renders inside the providers.
 *
 * @param ui - What to render.
 * @param locale - The language.
 * @param scheme - Light or dark.
 * @returns The rendered tree, once rendered (Testing Library 14 renders asynchronously).
 */
export async function renderInApp(
  ui: ReactNode,
  locale: SupportedLocale,
  scheme: ColorScheme = 'light',
): Promise<RenderResult> {
  return await render(
    <AppProviders locale={locale} scheme={scheme}>
      {ui}
    </AppProviders>,
  );
}
