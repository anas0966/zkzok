import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMediaQueryMatch, WIDE_SCREEN_QUERY } from '../src/lib/media-query.ts';

/**
 * Shows what the hook returns, as text.
 *
 * @returns A paragraph naming the match.
 */
function Probe() {
  const wide = useMediaQueryMatch(WIDE_SCREEN_QUERY);
  return <p>{wide === undefined ? 'unknown' : wide ? 'wide' : 'narrow'}</p>;
}

/**
 * Installs a controllable `matchMedia`.
 *
 * @param initial - Whether the query matches at first.
 * @returns A function that changes the match and tells the listeners.
 */
function installMatchMedia(initial: boolean) {
  let matches = initial;
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() {
      return matches;
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
  return (next: boolean) => {
    matches = next;
    for (const listener of listeners) listener();
  };
}

describe('useMediaQueryMatch (P3-01)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('matches the Tailwind md breakpoint', () => {
    expect(WIDE_SCREEN_QUERY).toBe('(min-width: 48rem)');
  });

  it('follows the screen as it changes', () => {
    const resize = installMatchMedia(false);
    render(<Probe />);
    expect(screen.getByText('narrow')).toBeTruthy();
    act(() => {
      resize(true);
    });
    expect(screen.getByText('wide')).toBeTruthy();
  });

  it('is unknown where the browser cannot tell', () => {
    vi.stubGlobal('matchMedia', undefined);
    render(<Probe />);
    expect(screen.getByText('unknown')).toBeTruthy();
  });
});
