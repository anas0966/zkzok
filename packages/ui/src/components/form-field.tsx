/**
 * Label + control + helper/error layout shared by Input, Textarea and Select
 * (Figma: Input/Textarea "Label", "Helper", State=Error).
 * @module ui
 */
import { Label } from 'radix-ui';
import { createContext, useContext, useId, type ReactNode } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';

/**
 * Classes for the field box itself (input, textarea, select trigger): 1px input border,
 * radius 8, xs shadow, Body/Default text; focus → 2px ring; invalid → destructive border;
 * disabled → muted fill at 50%.
 */
export const FIELD_CONTROL_CLASSES =
  'w-full rounded-md border border-input bg-background text-body-default text-foreground shadow-xs outline-none transition-[color,box-shadow,border-color] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50';

/** Accessibility attributes a control inside a `FormField` must carry. */
export interface FormFieldControlProps {
  /** Id the label points to. */
  readonly id?: string;
  /** Id of the helper or error message. */
  readonly 'aria-describedby'?: string;
  /** Set when the field has an error. */
  readonly 'aria-invalid'?: true;
}

/** Field wiring for the control inside the nearest `FormField`; empty outside one. */
const FormFieldContext = createContext<FormFieldControlProps>({});

/**
 * Returns the id and ARIA attributes the surrounding `FormField` assigns to its control.
 * Input, Textarea and SelectTrigger spread these first, so explicit props still win.
 *
 * @returns The control attributes, or an empty object outside a `FormField`.
 * @see FormField - provides the values.
 */
export function useFormFieldControl(): FormFieldControlProps {
  return useContext(FormFieldContext);
}

/** Props of `FormField`. */
export interface FormFieldProps {
  /** Visible label (Label/Default). */
  readonly label: string;
  /** Helper text under the control (Body/Small, muted). */
  readonly helper?: string | undefined;
  /** Error message; replaces the helper, turns it destructive and marks the control invalid. */
  readonly error?: string | undefined;
  /** The control: Input, Textarea or a Select (its trigger picks up the field wiring). */
  readonly children: ReactNode;
  /** Extra classes for the wrapper. */
  readonly className?: string;
}

/**
 * Lays out a label, a control and its helper or error, and wires them for assistive
 * technology: the label targets the control, the message is announced via
 * `aria-describedby`, and an error sets `aria-invalid`.
 *
 * @param props - Label, helper, error and the control.
 * @returns The field.
 * @see useFormFieldControl - how controls read the wiring.
 */
export function FormField({
  label,
  helper,
  error,
  children,
  className,
}: FormFieldProps): React.JSX.Element {
  const id = useId();
  const controlId = `${id}-control`;
  const messageId = `${id}-message`;
  const message = error ?? helper;
  const control: FormFieldControlProps = {
    id: controlId,
    ...(message ? { 'aria-describedby': messageId } : {}),
    ...(error ? { 'aria-invalid': true as const } : {}),
  };
  return (
    <div className={mergeClassNames('flex flex-col gap-2', className)}>
      <Label.Root htmlFor={controlId} className="text-label-default text-foreground">
        {label}
      </Label.Root>
      <FormFieldContext.Provider value={control}>{children}</FormFieldContext.Provider>
      {message && (
        <p
          id={messageId}
          className={mergeClassNames(
            'text-body-small',
            error ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {message}
        </p>
      )}
    </div>
  );
}
