/**
 * Checkbox, Radio and Switch (Figma: Design System › Checkbox, Radio, Switch),
 * built on Radix for keyboard and screen-reader support.
 * @module ui
 */
import {
  Checkbox as CheckboxPrimitive,
  Label,
  RadioGroup as RadioGroupPrimitive,
  Switch as SwitchPrimitive,
} from 'radix-ui';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';

/** Focus and disabled classes shared by the three controls. */
const CHOICE_CONTROL_CLASSES =
  'shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50';

/** Props of `ChoiceLabel`. */
interface ChoiceLabelProps {
  /** Id of the control the label belongs to. */
  readonly htmlFor: string;
  /** Label text. */
  readonly children: ReactNode;
}

/**
 * The Body/Medium label next to a checkbox, radio or switch, 8px from the control.
 *
 * @param props - Target id and text.
 * @returns The label.
 */
export function ChoiceLabel({ htmlFor, children }: ChoiceLabelProps): React.JSX.Element {
  return (
    <Label.Root
      htmlFor={htmlFor}
      className="text-body-medium text-foreground peer-disabled:opacity-50"
    >
      {children}
    </Label.Root>
  );
}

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

/** Props of `Switch`. */
export interface SwitchProps extends ComponentProps<typeof SwitchPrimitive.Root> {
  /** Optional visible label. */
  readonly label?: ReactNode;
}

/**
 * A 36×20 switch: input-coloured track when off, primary when on; the 16px thumb slides
 * toward the inline end, so it moves left in Arabic.
 *
 * @param props - Optional label and Radix switch props.
 * @returns The switch, with its label when given.
 * @see ChoiceLabel - the label.
 */
export function Switch({ label, className, id, ...props }: SwitchProps): React.JSX.Element {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const control = (
    <SwitchPrimitive.Root
      id={controlId}
      className={mergeClassNames(
        CHOICE_CONTROL_CLASSES,
        'peer inline-flex h-5 w-9 items-center rounded-full bg-input px-0.5 transition-colors data-[state=checked]:bg-primary',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="block size-4 rounded-full bg-background shadow-xs transition-transform data-[state=checked]:translate-x-4 rtl:data-[state=checked]:-translate-x-4" />
    </SwitchPrimitive.Root>
  );
  if (label === undefined) return control;
  return (
    <div className="flex items-center gap-2">
      {control}
      <ChoiceLabel htmlFor={controlId}>{label}</ChoiceLabel>
    </div>
  );
}
