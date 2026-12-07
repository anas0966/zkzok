/**
 * Select (Figma: Design System › Select), built on Radix Select for keyboard and
 * screen-reader support.
 * @module ui
 */
import { Select as SelectPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { Icon } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';
import { FIELD_CONTROL_CLASSES, useFormFieldControl } from './form-field.tsx';

/** Root of a select: holds the value and open state. */
export const Select = SelectPrimitive.Root;
/** Shows the selected value, or the placeholder. */
export const SelectValue = SelectPrimitive.Value;

/**
 * The 36px field that opens the list, with a chevron at the inline end.
 *
 * @param props - Radix trigger props.
 * @returns The trigger button.
 * @see useFormFieldControl - label and error wiring from `FormField`.
 */
export function SelectTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger>): React.JSX.Element {
  const field = useFormFieldControl();
  return (
    <SelectPrimitive.Trigger
      {...field}
      className={mergeClassNames(
        FIELD_CONTROL_CLASSES,
        'flex h-9 items-center justify-between gap-2 px-3 text-start data-placeholder:text-muted-foreground',
        className,
      )}
      {...props}
    >
      <span className="truncate">{children}</span>
      <SelectPrimitive.Icon asChild>
        <Icon name="chev" className="text-muted-foreground" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

/**
 * The popover list, rendered in a portal with the md shadow.
 *
 * @param props - Radix content props.
 * @returns The list popover.
 */
export function SelectContent({
  className,
  children,
  position = 'popper',
  ...props
}: ComponentProps<typeof SelectPrimitive.Content>): React.JSX.Element {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        position={position}
        sideOffset={4}
        className={mergeClassNames(
          'z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-md border border-border bg-popover text-foreground shadow-md',
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport className="p-1">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

/**
 * One option. The check mark sits at the inline end of the selected item.
 *
 * @param props - Radix item props (`value` is required).
 * @returns The option.
 */
export function SelectItem({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Item>): React.JSX.Element {
  return (
    <SelectPrimitive.Item
      className={mergeClassNames(
        'relative flex cursor-default items-center rounded-sm py-1.5 ps-2 pe-8 text-body-default outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent',
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute end-2">
        <Icon name="check" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}
