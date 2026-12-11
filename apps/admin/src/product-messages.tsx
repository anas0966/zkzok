/**
 * The products section's messages, loaded with its routes (P2-05).
 * @module admin
 */
import { I18nScope } from '@zkzok/i18n/react';
import type { ReactNode } from 'react';
import { loadProductCatalog } from './messages.ts';

/**
 * Gives the product screens (15, 18, 18b, 18c) their messages; nothing shows until the
 * current language's have arrived, and a language switch keeps the screen mounted.
 *
 * @param props - The screen.
 * @param props.children - The screen.
 * @returns The scoped screen.
 * @see loadProductCatalog - what it loads.
 */
export function ProductMessages({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return <I18nScope loadCatalog={loadProductCatalog}>{children}</I18nScope>;
}
