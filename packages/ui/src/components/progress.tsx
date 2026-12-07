/**
 * Progress (Figma: Design System › Progress): an 8px bar for uploads, imports and setup steps.
 * @module ui
 */
import { Progress as ProgressPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';

/** Props of `Progress`. */
export interface ProgressProps extends Omit<
  ComponentProps<typeof ProgressPrimitive.Root>,
  'value'
> {
  /** Current value between 0 and `max`; values outside are clamped. */
  readonly value: number;
}

/**
 * Renders a progress bar: muted track, primary indicator. The indicator is sized with
 * `inline-size`, so it fills from the start of the line in both LTR and RTL.
 *
 * @param props - Value, optional `max` (default 100) and Radix progress props.
 * @returns The progress bar.
 */
export function Progress({
  value,
  max = 100,
  className,
  ...props
}: ProgressProps): React.JSX.Element {
  const clamped = Math.min(Math.max(value, 0), max);
  return (
    <ProgressPrimitive.Root
      value={clamped}
      max={max}
      className={mergeClassNames('h-2 w-full overflow-hidden rounded-full bg-muted', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className="h-full rounded-full bg-primary transition-[inline-size]"
        style={{ inlineSize: `${String((clamped / max) * 100)}%` }}
      />
    </ProgressPrimitive.Root>
  );
}
