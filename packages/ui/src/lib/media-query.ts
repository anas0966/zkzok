/**
 * Media queries read from React, to render only the layout that fits the screen.
 * @module ui
 */
import { useCallback, useSyncExternalStore } from 'react';

/** Tailwind's `md` breakpoint (48rem): from here on, wide layouts such as tables. */
export const WIDE_SCREEN_QUERY = '(min-width: 48rem)';

/**
 * Tells whether a media query matches now, and re-renders when that changes. Rendering one
 * layout instead of two (one hidden by CSS) halves the work on long lists.
 *
 * @param query - A CSS media query, e.g. `WIDE_SCREEN_QUERY`.
 * @returns Whether it matches; `undefined` where there is no `matchMedia` (tests, servers),
 *   so callers can fall back to rendering both layouts behind CSS.
 */
export function useMediaQueryMatch(query: string): boolean | undefined {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof matchMedia !== 'function') return () => undefined;
      const list = matchMedia(query);
      list.addEventListener('change', onChange);
      return () => {
        list.removeEventListener('change', onChange);
      };
    },
    [query],
  );
  const read = () => (typeof matchMedia === 'function' ? matchMedia(query).matches : undefined);
  return useSyncExternalStore(subscribe, read, () => undefined);
}
