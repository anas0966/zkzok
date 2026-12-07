/**
 * Tabs (Figma: Design System › Tabs, Tab item): segmented tabs; arrow keys follow the page direction.
 * @module ui
 */
import { Tabs as TabsPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';

/** Tabs root: holds the selected value (`value`/`defaultValue`, `onValueChange`). */
export const Tabs = TabsPrimitive.Root;

/**
 * The tab bar: muted fill, 2px padding, radius 10. Give it an `aria-label`.
 *
 * @param props - Radix tab list props.
 * @returns The tab list.
 * @see TabsTrigger - its items.
 */
export function TabsList({
  className,
  ...props
}: ComponentProps<typeof TabsPrimitive.List>): React.JSX.Element {
  return (
    <TabsPrimitive.List
      className={mergeClassNames(
        'inline-flex w-fit items-center rounded-lg bg-muted p-0.5',
        className,
      )}
      {...props}
    />
  );
}

/**
 * One tab: 4px/12px padding, radius 6, Label/Default. Active → background fill, xs shadow,
 * foreground text; inactive → muted text.
 *
 * @param props - Radix tab trigger props (`value` is required).
 * @returns The tab.
 */
export function TabsTrigger({
  className,
  ...props
}: ComponentProps<typeof TabsPrimitive.Trigger>): React.JSX.Element {
  return (
    <TabsPrimitive.Trigger
      className={mergeClassNames(
        'inline-flex items-center justify-center rounded-sm px-3 py-1 text-label-default whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs',
        className,
      )}
      {...props}
    />
  );
}

/**
 * The panel shown for the selected tab.
 *
 * @param props - Radix tab content props (`value` is required).
 * @returns The panel.
 */
export function TabsContent({
  className,
  ...props
}: ComponentProps<typeof TabsPrimitive.Content>): React.JSX.Element {
  return (
    <TabsPrimitive.Content
      className={mergeClassNames(
        'outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      {...props}
    />
  );
}
