import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { applyColorTheme, readPreferredColorTheme } from '../src/lib/theme.ts';
import { UiProviders } from '../src/components/providers.tsx';
import { useToast } from '../src/components/toast-queue.tsx';
import { Tooltip } from '../src/components/tooltip.tsx';

describe('color theme', () => {
  it('sets data-theme on the root and reads the system preference', () => {
    const root = document.createElement('html');
    applyColorTheme('dark', root);
    expect(root.dataset['theme']).toBe('dark');
    expect(readPreferredColorTheme(() => ({ matches: true }))).toBe('dark');
    expect(readPreferredColorTheme(() => ({ matches: false }))).toBe('light');
    expect(readPreferredColorTheme(undefined)).toBe('light');
  });
});

describe('UiProviders', () => {
  it('gives the tree tooltips, the toast queue and the direction', () => {
    // Uses the queue and a tooltip, which both need their providers.
    function Probe(): React.JSX.Element {
      useToast();
      return (
        <Tooltip content="hint">
          <button type="button">probe</button>
        </Tooltip>
      );
    }
    render(
      <UiProviders dir="rtl" closeLabel="إغلاق">
        <Probe />
      </UiProviders>,
    );
    expect(screen.getByRole('button', { name: 'probe' })).toBeInTheDocument();
  });
});
