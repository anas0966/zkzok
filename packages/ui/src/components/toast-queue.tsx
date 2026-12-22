/**
 * Show a toast from anywhere: `useToast().showToast({...})` inside a `ToastQueueProvider`.
 * @module ui
 */
import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { ToastProps, ToastProviderProps, ToastStack } from './toast.tsx';

/** What the lazily loaded toast module provides. */
interface ToastStackModule {
  readonly ToastStack: typeof ToastStack;
}

/**
 * Loads the toast viewport's code (Radix Toast), once: on the first toast, or earlier when the
 * page is idle, so the first toast does not wait for it (P4-01).
 *
 * @returns The module with `ToastStack`.
 * @see ToastQueueProvider - its only caller.
 */
function loadToastStack(): Promise<ToastStackModule> {
  toastStackModule ??= import('./toast.tsx');
  return toastStackModule;
}

/** The toast module once its loading started. */
let toastStackModule: Promise<ToastStackModule> | undefined;

/** The viewport and toasts, out of the first load. */
const LazyToastStack = lazy(async () => ({ default: (await loadToastStack()).ToastStack }));

/** How long after mount the toast code is fetched when the browser has no idle callback. */
const TOAST_PREFETCH_DELAY_MS = 3000;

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
 * @see ToastStack - the viewport and toasts, loaded on the first toast.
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
  // Mounted from the first toast on, so later toasts and closing animations keep one viewport.
  const [stackMounted, setStackMounted] = useState(false);
  if (toasts.length > 0 && !stackMounted) setStackMounted(true);
  useEffect(() => {
    // Fetch the toast code once the page is idle, off the first load's critical path.
    const startPrefetch = (): void => {
      void loadToastStack();
    };
    if (typeof requestIdleCallback === 'function') {
      const handle = requestIdleCallback(startPrefetch, { timeout: TOAST_PREFETCH_DELAY_MS });
      return () => {
        cancelIdleCallback(handle);
      };
    }
    const timer = setTimeout(startPrefetch, TOAST_PREFETCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return (
    <ToastQueueContext.Provider value={queue}>
      {children}
      {stackMounted && (
        <Suspense fallback={null}>
          <LazyToastStack
            {...providerProps}
            toasts={toasts}
            closeLabel={closeLabel}
            onDismiss={dismissToast}
          />
        </Suspense>
      )}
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
