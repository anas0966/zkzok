/**
 * Input, Textarea and NativeSelect (Figma: Design System › Input, Textarea, Select).
 * @module ui
 */
import type { ComponentProps } from 'react';
import { Icon, type IconName } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';
import { FIELD_CONTROL_CLASSES, useFormFieldControl } from './form-field.tsx';

/** Props of `Input`. */
export interface InputProps extends ComponentProps<'input'> {
  /** Optional icon at the start of the field (Figma "Show icon"), e.g. `search`. */
  readonly icon?: IconName;
}

/**
 * A 36px text field. With `icon`, the icon sits at the inline start and the text is
 * padded so it never overlaps, in both directions. Wrap in `FormField` for a label.
 *
 * @param props - Optional icon and native input props.
 * @returns The input, or the input with its icon.
 * @see FormField - label, helper and error wiring.
 * @see useFormFieldControl - reads that wiring.
 */
export function Input({ icon, className, type = 'text', ...props }: InputProps): React.JSX.Element {
  const field = useFormFieldControl();
  const input = (
    <input
      {...field}
      type={type}
      className={mergeClassNames(FIELD_CONTROL_CLASSES, 'h-9 px-3', icon && 'ps-9', className)}
      {...props}
    />
  );
  if (!icon) return input;
  return (
    <div className="relative">
      <Icon
        name={icon}
        className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
      />
      {input}
    </div>
  );
}

/**
 * A multi-line text field, 88px high by default, 8px/12px padding.
 *
 * @param props - Native textarea props.
 * @returns The textarea.
 * @see FormField - label, helper and error wiring.
 * @see useFormFieldControl - reads that wiring.
 */
export function Textarea({ className, ...props }: ComponentProps<'textarea'>): React.JSX.Element {
  const field = useFormFieldControl();
  return (
    <textarea
      {...field}
      className={mergeClassNames(FIELD_CONTROL_CLASSES, 'min-h-22 px-3 py-2', className)}
      {...props}
    />
  );
}

/**
 * A 36px native dropdown, for pages that work without JavaScript (the platform site's forms,
 * P5-13); with JavaScript, prefer `Select`. Wrap in `FormField` for a label.
 *
 * @param props - Native select props; the options are its children.
 * @returns The select.
 * @see FormField - label, helper and error wiring.
 */
export function NativeSelect({ className, ...props }: ComponentProps<'select'>): React.JSX.Element {
  const field = useFormFieldControl();
  return (
    <select
      {...field}
      className={mergeClassNames(FIELD_CONTROL_CLASSES, 'h-9 px-3', className)}
      {...props}
    />
  );
}
