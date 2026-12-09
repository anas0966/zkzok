/**
 * The Passkeys dialog (Figma 84b): each passkey with its authenticator, when it was added
 * and last used, rename and remove; and "Add a passkey" for this device.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDate } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogTrigger,
  FormField,
  Icon,
  IconButton,
  Input,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { AuthErrorAlert } from './auth-parts.tsx';
import {
  addPasskey,
  isPasskeySupported,
  listPasskeys,
  removePasskey,
  updatePasskeyName,
  type PasskeySummary,
} from './auth.ts';
import type { AdminCatalog } from './messages.ts';

/** Cache key of the signed-in person's passkeys. */
export const PASSKEYS_QUERY_KEY = ['passkeys'] as const;

/** Day, month and year, e.g. "3 Dec 2026" / "3 ديسمبر 2026". */
const DATE_FORMAT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

/**
 * Reads the passkey list through the cache (shared by the card's count and the dialog).
 *
 * @returns The query.
 * @see listPasskeys - the request.
 */
export function usePasskeys(): ReturnType<typeof useQuery<readonly PasskeySummary[]>> {
  return useQuery({ queryKey: PASSKEYS_QUERY_KEY, queryFn: listPasskeys });
}

/**
 * One passkey: its label, dates, and rename (inline) and remove actions.
 *
 * @param props - The passkey.
 * @returns The row.
 */
function PasskeyRow({ passkey }: { readonly passkey: PasskeySummary }): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  const queryClient = useQueryClient();
  const label = passkey.name ?? passkey.provider ?? t('admin.passkeys.fallbackName');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(label);
  const refresh = () => queryClient.invalidateQueries({ queryKey: PASSKEYS_QUERY_KEY });
  const rename = useMutation({
    mutationFn: () => updatePasskeyName(passkey.id, name),
    onSuccess: async () => {
      setEditing(false);
      await refresh();
    },
  });
  const remove = useMutation({ mutationFn: () => removePasskey(passkey.id), onSuccess: refresh });
  const added = t('admin.passkeys.added', {
    date: formatDate(locale, new Date(passkey.createdAt), DATE_FORMAT),
  });
  const used = passkey.lastUsedAt
    ? t('admin.passkeys.lastUsed', {
        date: formatDate(locale, new Date(passkey.lastUsedAt), DATE_FORMAT),
      })
    : t('admin.passkeys.neverUsed');
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border px-3 py-2.5">
      <AuthErrorAlert error={rename.error ?? remove.error} />
      {editing ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            rename.mutate();
          }}
        >
          <FormField label={t('admin.passkeys.nameLabel')} className="min-w-40 flex-1">
            <Input
              value={name}
              required
              maxLength={60}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </FormField>
          <Button type="submit" disabled={rename.isPending || !name.trim()}>
            {t('admin.passkeys.save')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setEditing(false);
              setName(label);
            }}
          >
            {t('admin.passkeys.cancel')}
          </Button>
        </form>
      ) : (
        <div className="flex items-center gap-3">
          <Icon name="key" size={20} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-label-default">{label}</span>
            <span className="text-body-small text-muted-foreground">
              {added} · {used}
            </span>
          </div>
          <IconButton
            icon="pencil"
            variant="ghost"
            size="sm"
            label={t('admin.passkeys.rename', { name: label })}
            onClick={() => {
              setEditing(true);
            }}
          />
          <IconButton
            icon="trash"
            variant="ghost"
            size="sm"
            label={t('admin.passkeys.remove', { name: label })}
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate();
            }}
          />
        </div>
      )}
    </li>
  );
}

/**
 * The "Manage passkeys" button and its dialog.
 *
 * @returns The trigger and the dialog.
 * @see addPasskey - adds one on this device.
 */
export function PasskeysDialog(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const passkeys = usePasskeys();
  const supported = isPasskeySupported();
  const add = useMutation({
    mutationFn: addPasskey,
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.passkeys.added.toast') });
      await queryClient.invalidateQueries({ queryKey: PASSKEYS_QUERY_KEY });
    },
  });
  const list = passkeys.data ?? [];
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) add.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" icon="key" className="self-start">
          {t('admin.profile.security.managePasskeys')}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={t('admin.passkeys.title')}
        description={t('admin.passkeys.description')}
        closeLabel={t('common.close')}
        footer={
          <Button
            icon="key"
            disabled={!supported || add.isPending}
            onClick={() => {
              add.mutate();
            }}
          >
            {t('admin.passkeys.add')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <AuthErrorAlert error={add.error} />
          {list.length > 0 ? (
            <ul className="flex flex-col gap-2" aria-label={t('admin.passkeys.title')}>
              {list.map((passkey) => (
                <PasskeyRow key={passkey.id} passkey={passkey} />
              ))}
            </ul>
          ) : (
            <p className="text-body-default text-muted-foreground">{t('admin.passkeys.empty')}</p>
          )}
          <p className="text-body-small text-muted-foreground">
            {t(supported ? 'admin.passkeys.note' : 'admin.passkeys.unsupported')}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
