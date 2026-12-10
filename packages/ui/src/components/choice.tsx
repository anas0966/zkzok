/**
 * Switch (Figma: Design System › Switch), built on Radix, and the label and focus styles it
 * shares with `Checkbox` and `Radio` (their own modules, so a page that only needs a switch
 * does not load them).
 * @module ui
 */
import { Label, Switch as SwitchPrimitive } from 'radix-ui';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';

/** Focus and disabled classes shared by the three controls. */
export const CHOICE_CONTROL_CLASSES =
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
