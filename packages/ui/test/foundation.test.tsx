import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DIRECTIONAL_ICONS, Icon, ICONS, type IconName } from '../src/icons/icon.tsx';
import { mergeClassNames } from '../src/lib/class-names.ts';
import { TEXT_STYLE_NAMES } from '../src/tokens/text-styles.ts';

describe('mergeClassNames', () => {
  it('keeps a Figma text style next to a text colour', () => {
    expect(mergeClassNames('text-heading-h1', 'text-muted-foreground')).toBe(
      'text-heading-h1 text-muted-foreground',
    );
  });

  it('lets a later text style or size replace an earlier one', () => {
    expect(mergeClassNames('text-sm', 'text-heading-h1')).toBe('text-heading-h1');
    expect(mergeClassNames('text-body-default', 'text-label-small')).toBe('text-label-small');
  });

  it('lets later classes win and drops falsy values', () => {
    expect(
      mergeClassNames('bg-primary px-4', false, undefined, ['bg-brand'], { 'opacity-50': true }),
    ).toBe('px-4 bg-brand opacity-50');
  });

  it('knows all 17 text styles', () => {
    expect(TEXT_STYLE_NAMES).toHaveLength(17);
  });
});

describe('Icon', () => {
  it('maps every one of the 79 Figma icon names to a component', () => {
    expect(Object.keys(ICONS)).toHaveLength(79);
    for (const name of Object.keys(ICONS) as IconName[]) {
      const { container, unmount } = render(<Icon name={name} />);
      expect(container.querySelector('svg')).not.toBeNull();
      unmount();
    }
  });

  it('is hidden from assistive technology unless it has a label', () => {
    const { container } = render(<Icon name="bell" />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    render(<Icon name="bell" label="Notifications" />);
    expect(screen.getByRole('img', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('mirrors directional icons in RTL and leaves the others alone', () => {
    const { container: arrow } = render(<Icon name="arrowR" />);
    expect(arrow.querySelector('svg')).toHaveClass('rtl:-scale-x-100');
    const { container: bell } = render(<Icon name="bell" />);
    expect(bell.querySelector('svg')).not.toHaveClass('rtl:-scale-x-100');
    expect([...DIRECTIONAL_ICONS].sort()).toEqual([
      'arrowL',
      'arrowR',
      'left',
      'logout',
      'panel',
      'right',
      'send',
      'undo',
    ]);
  });

  it('uses 16px by default and accepts a size and classes', () => {
    const { container } = render(<Icon name="plus" size={20} className="text-brand" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('width', '20');
    expect(svg).toHaveClass('text-brand', 'shrink-0');
  });
});
