/**
 * Pieces every catalog editor shares (Figma 18 and 65): the unsaved-changes bar, the dialog
 * that asks before leaving with unsaved changes, and a confirmation for destructive actions.
 * @module admin
 */
import { useI18n } from '@zkzok/i18n/react';
import { Button, Dialog, DialogContent, Icon } from '@zkzok/ui';
import type { ProductCatalog } from '../messages.ts';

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
