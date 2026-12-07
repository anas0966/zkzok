/**
 * Button and Icon Button (Figma: Design System › Button, Icon Button).
 * @module ui
 */
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { Icon, type IconName } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';

/**
 * Colour classes per Figma `Variant`, shared by `Button` and `IconButton` so the two
 * never drift apart. Hover states follow Figma (Outline/Ghost → accent, AI → ai border,
 * Brand → brand-hover).
 */
export const BUTTON_VARIANT_CLASSES = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/90',
  secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
  outline: 'border border-input bg-background text-foreground shadow-xs hover:bg-accent',
  ghost: 'text-foreground hover:bg-accent',
  destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
  ai: 'border border-ai-border bg-ai-subtle text-ai hover:border-ai',
  brand: 'bg-brand text-brand-foreground hover:bg-brand-hover',
} as const;

/** Classes every button shares: layout, radius 8, focus ring and the 50% disabled state. */
const BUTTON_BASE_CLASSES =
  'inline-flex shrink-0 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50';

/** Button classes: 36px high, 16px horizontal padding, 8px gap, Label/Default text. */
export const getButtonClasses = cva(
  `${BUTTON_BASE_CLASSES} h-9 gap-2 px-4 text-label-default whitespace-nowrap`,
  {
    variants: { variant: BUTTON_VARIANT_CLASSES },
    defaultVariants: { variant: 'default' },
  },
);

/** Props of `Button`. */
export interface ButtonProps
  extends ComponentProps<'button'>, VariantProps<typeof getButtonClasses> {
  /** Optional leading icon (Figma "Show icon"); placed at the start, so it moves with RTL. */
  readonly icon?: IconName;
  /** Render the child element (e.g. a link) with button styles instead of a `<button>`. */
  readonly asChild?: boolean;
}

/**
 * The design-system button. Defaults to `type="button"` so it never submits a form by accident.
 *
 * @param props - Variant, optional icon, `asChild` and native button props.
 * @returns The button element.
 * @see getButtonClasses - its classes.
 */
export function Button({
  variant,
  icon,
  asChild = false,
  className,
  children,
  type = 'button',
  ...props
}: ButtonProps): React.JSX.Element {
  const classes = mergeClassNames(getButtonClasses({ variant }), className);
  if (asChild)
    return (
      <Slot.Root className={classes} {...props}>
        {children}
      </Slot.Root>
    );
  return (
    <button type={type} className={classes} {...props}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

/** Icon Button classes: square 32/36/40px with the Button colours (Default, Outline, Ghost, AI). */
export const getIconButtonClasses = cva(BUTTON_BASE_CLASSES, {
  variants: {
    variant: {
      default: BUTTON_VARIANT_CLASSES.default,
      outline: BUTTON_VARIANT_CLASSES.outline,
      ghost: BUTTON_VARIANT_CLASSES.ghost,
      ai: BUTTON_VARIANT_CLASSES.ai,
    },
    size: { sm: 'size-8', md: 'size-9', lg: 'size-10' },
  },
  defaultVariants: { variant: 'ghost', size: 'md' },
});

/** Props of `IconButton`. */
export interface IconButtonProps
  extends Omit<ComponentProps<'button'>, 'children'>, VariantProps<typeof getIconButtonClasses> {
  /** The icon to show. */
  readonly icon: IconName;
  /** Accessible name, required because the button has no visible text. */
  readonly label: string;
}

/**
 * A square button that shows only an icon. `label` becomes its accessible name.
 *
 * @param props - Icon, label, variant, size and native button props.
 * @returns The button element.
 * @see getIconButtonClasses - its classes.
 */
export function IconButton({
  icon,
  label,
  variant,
  size,
  className,
  type = 'button',
  ...props
}: IconButtonProps): React.JSX.Element {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={mergeClassNames(getIconButtonClasses({ variant, size }), className)}
      {...props}
    >
      <Icon name={icon} size={size === 'lg' ? 20 : 16} />
    </button>
  );
}
