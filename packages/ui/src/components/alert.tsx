/**
 * Alert (Figma: Design System › Alert): an inline message with an icon, a title and details.
 * @module ui
 */
import type { ComponentProps, ReactNode } from 'react';
import { Icon, type IconName } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';
import { STATUS_TONE_CLASSES } from '../lib/tones.ts';

/** Colours and default icon per Figma `Variant`. */
const ALERT_VARIANTS = {
  default: { classes: 'border border-border bg-background text-foreground', icon: 'info' },
  // eslint-disable-next-line id-denylist -- Figma variant name, kept identical to the design.
  info: { classes: STATUS_TONE_CLASSES.info, icon: 'info' },
  success: { classes: STATUS_TONE_CLASSES.success, icon: 'ccheck' },
  warning: { classes: STATUS_TONE_CLASSES.warning, icon: 'alert' },
  destructive: { classes: STATUS_TONE_CLASSES.destructive, icon: 'alert' },
  ai: { classes: STATUS_TONE_CLASSES.ai, icon: 'sparkles' },
} as const satisfies Record<string, { classes: string; icon: IconName }>;

/** Props of `Alert`. */
export interface AlertProps extends Omit<ComponentProps<'div'>, 'title'> {
  /** Figma variant; defaults to `default`. */
  readonly variant?: keyof typeof ALERT_VARIANTS;
  /** Title (Body/Semibold). */
  readonly title: ReactNode;
  /** Replaces the variant's default icon. */
  readonly icon?: IconName;
  /** Details (Body/Default), shown under the title. */
  readonly children?: ReactNode;
}

/**
 * Renders an inline message: 16px padding, 12px gap, radius 10. Destructive alerts use
 * `role="alert"` so screen readers announce them at once; the others use `role="status"`.
 *
 * @param props - Variant, title, optional icon and details.
 * @returns The alert.
 */
export function Alert({
  variant = 'default',
  title,
  icon,
  className,
  children,
  ...props
}: AlertProps): React.JSX.Element {
  const config = ALERT_VARIANTS[variant];
  return (
    <div
      role={variant === 'destructive' ? 'alert' : 'status'}
      className={mergeClassNames('flex w-full gap-3 rounded-lg p-4', config.classes, className)}
      {...props}
    >
      <Icon name={icon ?? config.icon} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-body-semibold">{title}</p>
        {children !== undefined && (
          <div
            className={mergeClassNames(
              'text-body-default',
              variant === 'default' ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
