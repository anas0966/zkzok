/**
 * Sidebar item (Figma: Design System › Sidebar item): one navigation link in the admin sidebar.
 * @module ui
 */
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { Icon, type IconName } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';

/** Props of `SidebarItem`. */
export interface SidebarItemProps extends ComponentProps<'a'> {
  /** Icon at the inline start. */
  readonly icon: IconName;
  /** Marks the current page: accent fill, Body/Medium, `aria-current="page"`. */
  readonly active?: boolean;
  /** Optional counter at the inline end, e.g. open orders. */
  readonly count?: number;
  /** Render the child element (e.g. a router `Link`) instead of `<a>`, keeping icon and count. */
  readonly asChild?: boolean;
}

/**
 * Renders a 32px sidebar link with 8px padding and gap, radius 6. Hover and active use the
 * sidebar accent fill; inactive text is secondary-foreground.
 *
 * @param props - Icon, active state, count, `asChild` and native anchor props.
 * @returns The link.
 */
export function SidebarItem({
  icon,
  active = false,
  count,
  asChild = false,
  className,
  children,
  ...props
}: SidebarItemProps): React.JSX.Element {
  const Root = asChild ? Slot.Root : 'a';
  return (
    <Root
      aria-current={active ? 'page' : undefined}
      className={mergeClassNames(
        'flex h-8 w-full items-center gap-2 rounded-sm px-2 transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring',
        active
          ? 'bg-sidebar-accent text-body-medium text-foreground'
          : 'text-body-default text-secondary-foreground',
        className,
      )}
      {...props}
    >
      <Icon name={icon} className="shrink-0" />
      <Slot.Slottable>{children}</Slot.Slottable>
      {count !== undefined && (
        <span className="ms-auto text-label-small text-muted-foreground">{count}</span>
      )}
    </Root>
  );
}
