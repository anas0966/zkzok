/**
 * Show a toast from anywhere: `useToast().showToast({...})` inside a `ToastQueueProvider`.
 * @module ui
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Toast, ToastProvider, type ToastProps, type ToastProviderProps } from './toast.tsx';

/** What a toast shows; the same fields as `Toast` without the close label and open state. */
export type ToastOptions = Omit<ToastProps, 'closeLabel' | 'open' | 'onOpenChange' | 'defaultOpen'>;

/** What `useToast` returns. */
export interface ToastQueue {
  /** Shows a toast and returns its id. */
  readonly showToast: (options: ToastOptions) => string;
  /** Closes a toast early (e.g. a loading toast once the work is done). */
  readonly dismissToast: (id: string) => void;
}

/** The queue of the nearest provider; null outside one. */
const ToastQueueContext = createContext<ToastQueue | null>(null);

/** Props of `ToastQueueProvider`. */
export interface ToastQueueProviderProps extends Omit<ToastProviderProps, 'children'> {
  /** Accessible name of every close button, from the translations. */
  readonly closeLabel: string;
  /** The app. */
  readonly children: ReactNode;
}

/** A toast in the queue. */
interface QueuedToast {
  readonly id: string;
  readonly options: ToastOptions;
}

/**
 * Holds the shown toasts and renders them in the toast viewport; place it once near the app
 * root. Each toast is removed when it closes (timeout, swipe, Esc or its close button).
 *
 * @param props - Close label, Radix provider props (`duration`…) and the app.
 * @returns The provider.
 * @see useToast - shows toasts.
 * @see ToastProvider - the viewport.
 */
export function ToastQueueProvider({
  closeLabel,
  children,
  ...providerProps
}: ToastQueueProviderProps): React.JSX.Element {
  const [toasts, setToasts] = useState<readonly QueuedToast[]>([]);
  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);
  const showToast = useCallback((options: ToastOptions) => {
    const id = crypto.randomUUID();
    setToasts((current) => [...current, { id, options }]);
    return id;
  }, []);
  const queue = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);
  return (
    <ToastQueueContext.Provider value={queue}>
      <ToastProvider {...providerProps}>
        {children}
        {toasts.map(({ id, options }) => (
          <Toast
            key={id}
            {...options}
            closeLabel={closeLabel}
            open
            onOpenChange={(open) => {
              if (!open) dismissToast(id);
            }}
          />
        ))}
      </ToastProvider>
    </ToastQueueContext.Provider>
  );
}

/**
 * Returns `showToast` and `dismissToast` of the nearest `ToastQueueProvider`.
 *
 * @returns The toast queue.
 * @throws Error outside a `ToastQueueProvider`.
 * @see ToastQueueProvider - provides it.
 */
export function useToast(): ToastQueue {
  const queue = useContext(ToastQueueContext);
  if (!queue) throw new Error('useToast must be used inside a ToastQueueProvider.');
  return queue;
}
