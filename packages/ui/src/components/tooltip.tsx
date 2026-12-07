/**
 * Tooltip (Figma: Design System › Tooltip): a short hint on hover or keyboard focus.
 * @module ui
 */
import { Tooltip as TooltipPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';

/** Shares the open delay between tooltips; place it once near the app root. */
export const TooltipProvider = TooltipPrimitive.Provider;

/** Props of `Tooltip`. */
export interface TooltipProps extends Omit<
  ComponentProps<typeof TooltipPrimitive.Content>,
  'content' | 'children'
> {
  /** Hint text (Body/Small). */
  readonly content: ReactNode;
  /** The element that shows the hint; must accept a ref and focus (a button, a link…). */
  readonly children: React.ReactElement;
}

/**
 * Wraps an element so a primary-coloured hint (6px/12px padding, radius 8) appears on hover
 * and focus, and closes with Esc. `side="right"`/`"left"` follow the page direction in Radix.
 * Radix also closes it when the page scrolls, so a tooltip may not show when keyboard focus
 * scrolls its trigger into view: never put information that is needed only in a tooltip.
 *
 * @param props - Hint content, the trigger element and Radix content props (`side`…).
 * @returns The trigger with its tooltip.
 * @see TooltipProvider - required ancestor.
 */
export function Tooltip({
  content,
  children,
  className,
  sideOffset = 4,
  ...props
}: TooltipProps): React.JSX.Element {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          sideOffset={sideOffset}
          className={mergeClassNames(
            'z-50 max-w-xs rounded-md bg-primary px-3 py-1.5 text-body-small text-primary-foreground',
            className,
          )}
          {...props}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
