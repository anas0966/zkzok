/**
 * Checkbox (Figma: Design System › Checkbox), built on Radix for keyboard and screen-reader
 * support.
 * @module ui
 */
import { Checkbox as CheckboxPrimitive } from 'radix-ui';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';
import { CHOICE_CONTROL_CLASSES, ChoiceLabel } from './choice.tsx';

/** Props of `Checkbox`. */
export interface CheckboxProps extends ComponentProps<typeof CheckboxPrimitive.Root> {
  /** Optional visible label (Figma "Show label"). */
  readonly label?: ReactNode;
}

/**
 * A 16px checkbox: off → ring border; on → primary with a check; `checked="indeterminate"`
 * → primary with a minus.
 *
 * @param props - Optional label and Radix checkbox props.
 * @returns The checkbox, with its label when given.
 * @see ChoiceLabel - the label.
 */
export function Checkbox({ label, className, id, ...props }: CheckboxProps): React.JSX.Element {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const box = (
    <CheckboxPrimitive.Root
      id={controlId}
      className={mergeClassNames(
        CHOICE_CONTROL_CLASSES,
        'peer group grid size-4 place-items-center rounded-[4px] border border-ring bg-background data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary',
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="text-primary-foreground">
        <Icon
          name="check"
          size={12}
          strokeWidth={3}
          className="group-data-[state=indeterminate]:hidden"
        />
        <Icon
          name="minus"
          size={12}
          strokeWidth={3}
          className="hidden group-data-[state=indeterminate]:block"
        />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
  if (label === undefined) return box;
  return (
    <div className="flex items-center gap-2">
      {box}
      <ChoiceLabel htmlFor={controlId}>{label}</ChoiceLabel>
    </div>
  );
}
