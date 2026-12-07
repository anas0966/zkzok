/**
 * The providers every app wraps around its tree once.
 * @module ui
 */
import { Direction } from 'radix-ui';
import type { ReactNode } from 'react';
import { ToastQueueProvider } from './toast-queue.tsx';
import { TooltipProvider } from './tooltip.tsx';

/** Props of `UiProviders`. */
export interface UiProvidersProps {
  /** Page direction, so Radix keyboard navigation, placement and swipes follow it. */
  readonly dir: 'rtl' | 'ltr';
  /** Accessible name of toast close buttons, from the translations. */
  readonly closeLabel: string;
  /** The app. */
  readonly children: ReactNode;
}

/**
 * Wraps an app in Radix's direction, the tooltip delay and the toast queue.
 *
 * @param props - Direction, close label and the app.
 * @returns The wrapped tree.
 * @see ToastQueueProvider - `useToast`.
 * @see TooltipProvider - shared tooltip delay.
 */
export function UiProviders({ dir, closeLabel, children }: UiProvidersProps): React.JSX.Element {
  return (
    <Direction.Provider dir={dir}>
      <TooltipProvider delayDuration={200}>
        <ToastQueueProvider closeLabel={closeLabel}>{children}</ToastQueueProvider>
      </TooltipProvider>
    </Direction.Provider>
  );
}
