/**
 * Badge (Figma: Design System › Badge): short status labels for orders, payments and AI output.
 * @module ui
 */
import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { Icon, type IconName } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';
import { STATUS_TONE_CLASSES } from '../lib/tones.ts';

/** Badge classes: 2px/8px padding, 4px gap, radius 6, Label/Small text; colours per variant. */
export const getBadgeClasses = cva(
  'inline-flex w-fit shrink-0 items-center gap-1 rounded-sm px-2 py-0.5 text-label-small whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground',
        secondary: 'bg-secondary text-secondary-foreground',
        outline: 'border border-border text-foreground',
        ...STATUS_TONE_CLASSES,
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

/** Props of `Badge`. */
export interface BadgeProps extends ComponentProps<'span'>, VariantProps<typeof getBadgeClasses> {
  /** Optional 12px icon before the label (Figma "Show icon"). */
  readonly icon?: IconName;
}

/**
 * Renders a status label. Use the status variants (success, warning, destructive, info)
 * for order and payment states, and `ai` for assistant output.
 *
 * @param props - Variant, optional icon and native span props.
 * @returns The badge.
 * @see getBadgeClasses - its classes.
 */
export function Badge({
  variant,
  icon,
  className,
  children,
  ...props
}: BadgeProps): React.JSX.Element {
  return (
    <span className={mergeClassNames(getBadgeClasses({ variant }), className)} {...props}>
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  );
}
