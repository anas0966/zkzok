/**
 * Dropdown menu (Figma: Design System › Dropdown menu, Dropdown item).
 * @module ui
 */
import { DropdownMenu as MenuPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { Icon, type IconName } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';

/** Menu root: holds the open state. */
export const DropdownMenu = MenuPrimitive.Root;

/** The element that opens the menu; use `asChild` with a `Button` or `IconButton`. */
export const DropdownMenuTrigger = MenuPrimitive.Trigger;

/**
 * The menu panel: 236px wide, 4px padding, 2px gap, radius 10, popover fill, border, md shadow.
 *
 * @param props - Radix menu content props (`align`, `side`…).
 * @returns The menu in a portal.
 * @see DropdownMenuItem - its items.
 */
export function DropdownMenuContent({
  className,
  sideOffset = 4,
  ...props
}: ComponentProps<typeof MenuPrimitive.Content>): React.JSX.Element {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        sideOffset={sideOffset}
        className={mergeClassNames(
          'z-50 flex w-59 flex-col gap-0.5 rounded-lg border border-border bg-popover p-1 text-foreground shadow-md',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

/** Props of `DropdownMenuItem`. */
export interface DropdownMenuItemProps extends ComponentProps<typeof MenuPrimitive.Item> {
  /** Optional icon at the inline start. */
  readonly icon?: IconName;
  /** Optional keyboard shortcut hint at the inline end, e.g. `⌘D`. */
  readonly shortcut?: string;
  /** Destructive action (Figma State=Destructive), e.g. Delete. */
  readonly destructive?: boolean;
}

/**
 * One menu item: 32px high, 6px/8px padding, 8px gap, radius 6, Body/Default; highlighted
 * with the accent fill; destructive items use the destructive colour.
 *
 * @param props - Icon, shortcut, destructive flag and Radix item props (`onSelect`…).
 * @returns The menu item.
 */
export function DropdownMenuItem({
  icon,
  shortcut,
  destructive = false,
  className,
  children,
  ...props
}: DropdownMenuItemProps): React.JSX.Element {
  return (
    <MenuPrimitive.Item
      className={mergeClassNames(
        'flex h-8 cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-body-default outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent',
        destructive ? 'text-destructive' : 'text-foreground',
        className,
      )}
      {...props}
    >
      {icon && <Icon name={icon} />}
      {children}
      {shortcut && (
        <span className="ms-auto text-body-small text-muted-foreground" aria-hidden="true">
          {shortcut}
        </span>
      )}
    </MenuPrimitive.Item>
  );
}

/**
 * A 1px border-coloured line between groups of items.
 *
 * @param props - Radix separator props.
 * @returns The separator.
 */
export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Separator>): React.JSX.Element {
  return (
    <MenuPrimitive.Separator
      className={mergeClassNames('-mx-1 h-px bg-border', className)}
      {...props}
    />
  );
}
