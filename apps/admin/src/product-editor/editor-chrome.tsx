/**
 * Pieces every editor shares (products and collections, Figma 18 and 65; content pages, P3-06b):
 * what shows before the form (not found, cannot load, loading), the unsaved-changes bar, the
 * guard and dialog that ask before leaving with unsaved changes, and a confirmation for
 * destructive actions.
 * @module admin
 */
import { useBlocker } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Button, Dialog, DialogContent, Icon, Skeleton } from '@zkzok/ui';
import type { ProductCatalog } from '../messages.ts';
import { NotFoundPage } from '../pages.tsx';
import type { ProductFormErrors } from './form.ts';

/** Props of `UnsavedChangesBar`. */
export interface UnsavedChangesBarProps {
  /** Whether a save is running (buttons wait). */
  readonly saving: boolean;
  /** Offers "Discard" (a saved record; a new one has nothing to go back to). */
  readonly onDiscard: (() => void) | null;
}

/**
 * The bar that saves the editor's form (its submit button) or discards the changes: at the
 * bottom on phones (above the tab bar), floating at the end on wider screens.
 *
 * @param props - Whether a save runs, and how to discard.
 * @returns The bar.
 */
export function UnsavedChangesBar({
  saving,
  onDiscard,
}: UnsavedChangesBarProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  return (
    <div
      role="region"
      aria-label={t('admin.productEditor.unsaved')}
      className="fixed inset-x-0 bottom-16 z-40 flex items-center justify-end gap-3 border-t border-border bg-background p-3 md:bottom-4 md:start-auto md:end-6 md:inset-x-auto md:rounded-lg md:border md:bg-foreground md:text-background md:shadow-lg"
    >
      <span className="me-auto flex items-center gap-2 text-label-default md:me-4">
        <Icon name="info" size={16} />
        {t('admin.productEditor.unsaved')}
      </span>
      {onDiscard && (
        <Button type="button" variant="ghost" onClick={onDiscard} disabled={saving}>
          {t('admin.productEditor.discard')}
        </Button>
      )}
      <Button type="submit" variant={onDiscard ? 'outline' : 'default'} disabled={saving}>
        {saving ? t('admin.productEditor.saving') : t('common.save')}
      </Button>
    </div>
  );
}

/** What `useBlocker` (with its resolver) gives the leave dialog. */
export interface LeaveBlocker {
  readonly status: string;
  readonly reset?: (() => void) | undefined;
  readonly proceed?: (() => void) | undefined;
}

/**
 * Holds the person on the editor while it has unsaved changes: in-app navigation asks first
 * (`LeaveGuardDialog`), and the browser warns before the tab closes.
 *
 * @param unsaved - Whether the form differs from what is saved.
 * @param busy - Whether a save or deletion is running (it navigates on its own).
 * @returns The blocker for `LeaveGuardDialog`.
 */
export function useLeaveGuard(unsaved: boolean, busy: boolean): LeaveBlocker {
  return useBlocker({
    shouldBlockFn: () => unsaved && !busy,
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  });
}

/**
 * Asks before leaving an editor with unsaved changes; open while navigation is blocked.
 *
 * @param props - The router's blocker.
 * @param props.blocker - Its status and how to stay or leave.
 * @returns The dialog.
 */
export function LeaveGuardDialog({
  blocker,
}: {
  readonly blocker: LeaveBlocker;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  return (
    <Dialog
      open={blocker.status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) blocker.reset?.();
      }}
    >
      <DialogContent
        title={t('admin.productEditor.leave.title')}
        description={t('admin.productEditor.leave.body')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => blocker.reset?.()}>
              {t('admin.productEditor.leave.stay')}
            </Button>
            <Button type="button" variant="destructive" onClick={() => blocker.proceed?.()}>
              {t('admin.productEditor.leave.leave')}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}

/** Props of `ConfirmDialog`. */
export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description: string;
  /** The destructive button's text. */
  readonly confirmLabel: string;
  /** Whether the action runs (the button waits). */
  readonly pending: boolean;
  readonly onConfirm: () => void;
}

/**
 * Asks to confirm a destructive action (delete, remove), with Cancel beside it.
 *
 * @param props - Open state, texts, and the action.
 * @returns The dialog.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  pending,
  onConfirm,
}: ConfirmDialogProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        description={description}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button type="button" variant="destructive" disabled={pending} onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}

/**
 * Saves a form once it has been checked: the problems by field show and nothing is sent, or
 * the problems clear and the input is saved (products, collections, content pages).
 *
 * @param result - The checked form: its input, or its problems by field.
 * @param setErrors - Shows the problems by field.
 * @param onInvalid - What else to do for a refused form (e.g. a toast).
 * @param save - Saves the input.
 */
export function submitCheckedForm<Input>(
  result: { readonly input: Input } | { readonly errors: ProductFormErrors },
  setErrors: (errors: ProductFormErrors) => void,
  onInvalid: () => void,
  save: (input: Input) => void,
): void {
  if ('errors' in result) {
    setErrors(result.errors);
    onInvalid();
    return;
  }
  setErrors({});
  save(result.input);
}

/**
 * What an editor shows until its form can: the not-found page for a record that is not there
 * (or not the person's), an alert when it cannot load, or placeholders while it loads.
 *
 * @param props - The editor's state and its alert.
 * @param props.missing - Whether the record is not there.
 * @param props.failed - Whether the record or its store could not load.
 * @param props.errorTitle - The alert's text.
 * @param props.cards - How many card placeholders to show while loading.
 * @returns The state.
 * @see isRecordMissing - `missing`.
 */
export function EditorLoadState({
  missing,
  failed,
  errorTitle,
  cards = 1,
}: {
  readonly missing: boolean;
  readonly failed: boolean;
  readonly errorTitle: string;
  readonly cards?: number;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  if (missing) return <NotFoundPage />;
  if (failed) return <Alert variant="destructive" title={errorTitle} role="alert" />;
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <span className="sr-only">{t('common.loading')}</span>
      <Skeleton className="h-8 w-64" />
      {Array.from({ length: cards }, (_, card) => (
        <Skeleton key={card} className="h-48 w-full" />
      ))}
    </div>
  );
}
