/**
 * Dialog (Figma: Patterns › Dialog): a modal for confirmations and short forms.
 * @module ui
 */
import { Dialog as DialogPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { IconButton } from './button.tsx';
import { mergeClassNames } from '../lib/class-names.ts';
import {
  SURFACE_DESCRIPTION_CLASSES,
  SURFACE_FOOTER_CLASSES,
  SURFACE_TITLE_CLASSES,
} from '../lib/surfaces.ts';

/** Dialog root: holds the open state (`open`/`defaultOpen`, `onOpenChange`). */
export const Dialog = DialogPrimitive.Root;

/** The element that opens the dialog; use `asChild` with a `Button`. */
export const DialogTrigger = DialogPrimitive.Trigger;

/** Props of `DialogContent`. */
export interface DialogContentProps extends Omit<
  ComponentProps<typeof DialogPrimitive.Content>,
  'title'
> {
  /** Title (Heading/H5); also the dialog's accessible name. */
  readonly title: ReactNode;
  /** Description (Body/Default, muted); also the accessible description. */
  readonly description?: ReactNode;
  /** Accessible name of the close button, from the translations. */
  readonly closeLabel: string;
  /** Actions in the footer, e.g. Cancel and a Destructive confirm button. */
  readonly footer?: ReactNode;
}

/**
 * The modal: 480px (or the caller's width class), never wider than the screen, radius 12, popover fill, lg shadow, over a
 * 50% black overlay. Focus is trapped inside, Esc closes it, and focus returns to the trigger.
 *
 * Uses the surface classes from `lib/surfaces.ts` (footer shared with Card).
 *
 * @param props - Title, description, close label, footer, body and Radix content props.
 * @returns The dialog in a portal.
 */
export function DialogContent({
  title,
  description,
  closeLabel,
  footer,
  className,
  children,
  ...props
}: DialogContentProps): React.JSX.Element {
  return (
    <DialogPrimitive.Portal>
      {/* Overlay colour has no Figma variable yet; see the open note in docs/status.md. */}
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
      <DialogPrimitive.Content
        className={mergeClassNames(
          'fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-120 flex-col overflow-hidden rounded-xl border border-border bg-popover text-foreground shadow-lg outline-none',
          className,
          // Last, so that no caller's max width puts the dialog's edges off a phone's screen
          // (P4-13): a wider dialog asks with a width class.
          'max-w-[calc(100vw-2rem)]',
        )}
        {...(description === undefined ? { 'aria-describedby': undefined } : {})}
        {...props}
      >
        <div className="flex shrink-0 items-start gap-3 px-6 pt-6 pb-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <DialogPrimitive.Title className={SURFACE_TITLE_CLASSES}>{title}</DialogPrimitive.Title>
            {description !== undefined && (
              <DialogPrimitive.Description className={SURFACE_DESCRIPTION_CLASSES}>
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close asChild>
            <IconButton icon="x" label={closeLabel} size="sm" className="-me-2 -mt-1" />
          </DialogPrimitive.Close>
        </div>
        {/* A tall body scrolls between the fixed title and actions (phones, P1-11). */}
        {children !== undefined && (
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">{children}</div>
        )}
        {footer !== undefined && (
          <div className={mergeClassNames('shrink-0', SURFACE_FOOTER_CLASSES)}>{footer}</div>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
