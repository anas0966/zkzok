/**
 * Radio group and radio (Figma: Design System › Radio), built on Radix for keyboard and
 * screen-reader support.
 * @module ui
 */
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';
import { CHOICE_CONTROL_CLASSES, ChoiceLabel } from './choice.tsx';

/**
 * Group of radios; arrow keys move between them, following the page direction.
 *
 * @param props - Radix radio group props (`value`, `onValueChange`, `aria-label`…).
 * @returns The group.
 * @see Radio - its items.
 */
export function RadioGroup({
  className,
  ...props
}: ComponentProps<typeof RadioGroupPrimitive.Root>): React.JSX.Element {
  return (
    <RadioGroupPrimitive.Root className={mergeClassNames('grid gap-3', className)} {...props} />
  );
}

/** Props of `Radio`. */
export interface RadioProps extends ComponentProps<typeof RadioGroupPrimitive.Item> {
  /** Visible label. */
  readonly label: ReactNode;
}

/**
 * One radio inside a `RadioGroup`: 16px circle with a primary border and an 8px dot when selected.
 *
 * @param props - Label and Radix radio item props (`value` is required).
 * @returns The radio with its label.
 * @see ChoiceLabel - the label.
 */
export function Radio({ label, className, id, ...props }: RadioProps): React.JSX.Element {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  return (
    <div className="flex items-center gap-2">
      <RadioGroupPrimitive.Item
        id={controlId}
        className={mergeClassNames(
          CHOICE_CONTROL_CLASSES,
          'peer grid size-4 place-items-center rounded-full border border-primary bg-background',
          className,
        )}
        {...props}
      >
        <RadioGroupPrimitive.Indicator className="size-2 rounded-full bg-primary" />
      </RadioGroupPrimitive.Item>
      <ChoiceLabel htmlFor={controlId}>{label}</ChoiceLabel>
    </div>
  );
}
