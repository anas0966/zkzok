/**
 * Toast (Figma: Design System › Toast): a short, temporary message after an action.
 * @module ui
 */
import { Direction, Toast as ToastPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { IconButton, getButtonClasses } from './button.tsx';
import { Icon, type IconName } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';

/** Icon and icon colour per Figma `Variant`. */
const TOAST_VARIANTS = {
  success: { icon: 'ccheck', classes: 'text-success' },
  error: { icon: 'alert', classes: 'text-destructive' },
  // eslint-disable-next-line id-denylist -- Figma variant name, kept identical to the design.
  info: { icon: 'info', classes: 'text-info' },
  loading: { icon: 'refresh', classes: 'text-muted-foreground motion-safe:animate-spin' },
} as const satisfies Record<string, { icon: IconName; classes: string }>;

/** Props of `ToastProvider`. */
export type ToastProviderProps = ComponentProps<typeof ToastPrimitive.Provider>;

/**
 * Holds the toasts and their viewport (bottom, inline end). Swiping to dismiss goes toward
 * the inline end, so it is rightward in English and leftward in Arabic, read from the
 * nearest Radix `Direction.Provider`.
 *
 * @param props - Radix provider props (`duration`, `swipeDirection`…) and the toasts.
 * @returns The provider with its viewport.
 */
export function ToastProvider({ children, ...props }: ToastProviderProps): React.JSX.Element {
  const direction = Direction.useDirection();
  return (
    <ToastPrimitive.Provider swipeDirection={direction === 'rtl' ? 'left' : 'right'} {...props}>
      {children}
      <ToastPrimitive.Viewport className="fixed end-4 bottom-4 z-50 flex w-90 max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none" />
    </ToastPrimitive.Provider>
  );
}

/** An optional button in a toast, e.g. "Undo". */
export interface ToastActionOptions {
  /** Visible label. */
  readonly label: string;
  /** How to do the same without the toast, read by screen readers (Radix requirement). */
  readonly altText: string;
  /** Runs when pressed. */
  readonly onClick: () => void;
}

/** Props of `Toast`. */
export interface ToastProps extends Omit<ComponentProps<typeof ToastPrimitive.Root>, 'title'> {
  /** Figma variant; decides the icon. Defaults to `info`. */
  readonly variant?: keyof typeof TOAST_VARIANTS;
  /** Title (Body/Semibold). */
  readonly title: ReactNode;
  /** Details (Body/Small, muted). */
  readonly description?: ReactNode;
  /** Optional action button (Figma "Show action"). */
  readonly action?: ToastActionOptions;
  /** Accessible name of the close button, from the translations. */
  readonly closeLabel: string;
}

/**
 * Renders one toast: 16px padding, 12px gap, radius 10, popover fill, lg shadow.
 * The loading icon spins only when the user allows motion.
 *
 * @param props - Variant, texts, optional action, close label and Radix toast props.
 * @returns The toast; place it inside `ToastProvider`.
 * @see ToastProvider - required ancestor.
 * @see getButtonClasses - the action button style.
 */
export function Toast({
  variant = 'info',
  title,
  description,
  action,
  closeLabel,
  className,
  ...props
}: ToastProps): React.JSX.Element {
  const config = TOAST_VARIANTS[variant];
  return (
    <ToastPrimitive.Root
      className={mergeClassNames(
        'flex items-center gap-3 rounded-lg border border-border bg-popover p-4 text-foreground shadow-lg',
        className,
      )}
      {...props}
    >
      <Icon name={config.icon} className={mergeClassNames('shrink-0', config.classes)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <ToastPrimitive.Title className="text-body-semibold">{title}</ToastPrimitive.Title>
        {description !== undefined && (
          <ToastPrimitive.Description className="text-body-small text-muted-foreground">
            {description}
          </ToastPrimitive.Description>
        )}
      </div>
      {action && (
        <ToastPrimitive.Action
          altText={action.altText}
          onClick={action.onClick}
          className={mergeClassNames(
            getButtonClasses({ variant: 'outline' }),
            'h-7 px-2.5 text-label-small',
          )}
        >
          {action.label}
        </ToastPrimitive.Action>
      )}
      <ToastPrimitive.Close asChild>
        <IconButton icon="x" label={closeLabel} variant="ghost" size="sm" />
      </ToastPrimitive.Close>
    </ToastPrimitive.Root>
  );
}

/** Props of `ToastStack`. */
export interface ToastStackProps extends Omit<ToastProviderProps, 'children'> {
  /** The shown toasts, oldest first, each with its id. */
  readonly toasts: readonly {
    readonly id: string;
    readonly options: Omit<ToastProps, 'closeLabel'>;
  }[];
  /** Accessible name of every close button. */
  readonly closeLabel: string;
  /** Called with a toast's id once it closes (timeout, swipe, Esc or its close button). */
  readonly onDismiss: (id: string) => void;
}

/**
 * Renders the queue's toasts in their viewport. `ToastQueueProvider` loads this module only
 * when the first toast is shown, so Radix Toast stays out of the admin's first load (P4-01).
 *
 * @param props - The toasts, close label, dismiss callback and Radix provider props.
 * @returns The provider, viewport and toasts.
 * @see ToastQueueProvider - loads and feeds it.
 * @see Toast - each toast.
 */
export function ToastStack({
  toasts,
  closeLabel,
  onDismiss,
  ...providerProps
}: ToastStackProps): React.JSX.Element {
  return (
    <ToastProvider {...providerProps}>
      {toasts.map(({ id, options }) => (
        <Toast
          key={id}
          {...options}
          closeLabel={closeLabel}
          open
          onOpenChange={(open) => {
            if (!open) onDismiss(id);
          }}
        />
      ))}
    </ToastProvider>
  );
}
