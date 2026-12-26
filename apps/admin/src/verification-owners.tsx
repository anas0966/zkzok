/**
 * The wizard's owners step (Figma 152, P5-03b): everyone who owns 25% or more and the one who
 * manages the business, each with an identity check the owner finishes on a phone (a QR code
 * and a link; the provider keeps the ID and the selfie). Ownership adds up to 100% at most.
 * @module admin
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MARKET_COUNTRY_CODES } from '@zkzok/core/stores/catalog';
import { formatRegionName } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Dialog,
  DialogContent,
  FormField,
  IconButton,
  Input,
  readInitials,
  useToast,
} from '@zkzok/ui';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { FilterSelect } from './filter-select.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import type { VerificationCatalog } from './messages.ts';
import {
  buildVerificationQueryKey,
  requestIdentityCheck,
  requestOwnerRemoval,
  submitVerificationOwner,
  type StoreVerificationRecord,
  type VerificationOwnerInput,
} from './verification-api.ts';

/** An owner of the verification. */
type VerificationOwner = StoreVerificationRecord['owners'][number];

/** The roles an owner may have (152). */
const OWNER_ROLES = ['director', 'shareholder', 'manager'] as const;

/** Each identity state's badge. */
const IDENTITY_BADGES = {
  notStarted: 'warning',
  pending: 'info',
  verified: 'success',
  failed: 'destructive',
} as const;

/** The owner form, as typed. */
interface OwnerForm {
  readonly fullName: string;
  readonly role: VerificationOwnerInput['role'];
  readonly ownershipPercent: string;
  readonly nationality: string;
}

/**
 * Turns the owner form into the save's input, or names the field that is not filled.
 *
 * @param form - The form.
 * @returns The input, or the empty field.
 */
export function convertOwnerForm(
  form: OwnerForm,
): VerificationOwnerInput | { readonly missing: keyof OwnerForm } {
  const fullName = form.fullName.trim();
  if (!fullName) return { missing: 'fullName' };
  const percent = Number(form.ownershipPercent);
  if (form.ownershipPercent.trim() === '' || !Number.isInteger(percent)) {
    return { missing: 'ownershipPercent' };
  }
  return {
    fullName,
    role: form.role,
    ownershipPercent: percent,
    nationality: form.nationality,
  };
}

/**
 * The owners step: the list, the total, an owner's dialog, and a started identity check.
 *
 * @param props - The store, its name and verification, and the step's way on.
 * @param props.storeId - The store.
 * @param props.storeName - The store's name, in the title.
 * @param props.record - The verification.
 * @returns The step.
 */
export function VerificationOwnersStep({
  storeId,
  storeName,
  record,
}: {
  readonly storeId: string;
  readonly storeName: string;
  readonly record: StoreVerificationRecord;
}): React.JSX.Element {
  const { t, locale } = useI18n<VerificationCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [editing, setEditing] = useState<VerificationOwner | 'new' | null>(null);
  const [check, setCheck] = useState<{ readonly name: string; readonly url: string } | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: buildVerificationQueryKey(storeId, 'verification') });
  const start = useMutation({
    mutationFn: (owner: VerificationOwner) => requestIdentityCheck(storeId, owner.id),
    onSuccess: async (url, owner) => {
      setCheck({ name: owner.fullName, url });
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('verification.wizard.error.save') });
    },
  });
  const remove = useMutation({
    mutationFn: (owner: VerificationOwner) => requestOwnerRemoval(storeId, owner.id),
    onSuccess: refresh,
    onError: () => {
      showToast({ variant: 'error', title: t('verification.wizard.error.save') });
    },
  });
  const total = record.owners.reduce((sum, owner) => sum + owner.ownershipPercent, 0);
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('verification.owners.title', { store: storeName })}</h1>
        <p className="text-body-default text-muted-foreground">
          {t('verification.owners.description')}
        </p>
      </header>
      {record.owners.length === 0 && (
        <p className="text-body-small text-muted-foreground">{t('verification.owners.empty')}</p>
      )}
      <ul className="flex flex-col gap-3">
        {record.owners.map((owner) => (
          <li
            key={owner.id}
            className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3"
          >
            <Avatar initials={readInitials(owner.fullName)} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-body-semibold" dir="auto">
                {owner.fullName}
              </span>
              <span className="text-body-small text-muted-foreground">
                {t('verification.owners.line', {
                  role: t(`verification.owners.role.${owner.role}`),
                  percent: owner.ownershipPercent,
                  nationality: formatRegionName(locale, owner.nationality),
                })}
              </span>
            </span>
            <Badge variant={IDENTITY_BADGES[owner.identityStatus]}>
              {t(`verification.owners.identity.${owner.identityStatus}`)}
            </Badge>
            {owner.identityStatus !== 'verified' && (
              <Button
                variant="outline"
                disabled={start.isPending}
                onClick={() => {
                  start.mutate(owner);
                }}
              >
                {t('verification.owners.verifyId')}
              </Button>
            )}
            <IconButton
              icon="pencil"
              variant="ghost"
              label={t('verification.owners.edit', { name: owner.fullName })}
              onClick={() => {
                setEditing(owner);
              }}
            />
            <IconButton
              icon="trash"
              variant="ghost"
              label={t('verification.owners.remove', { name: owner.fullName })}
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate(owner);
              }}
            />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="outline"
          icon="plus"
          onClick={() => {
            setEditing('new');
          }}
        >
          {t('verification.owners.add')}
        </Button>
        {record.owners.length > 0 && (
          <span className="text-body-small text-muted-foreground">
            {t('verification.owners.total', { percent: total })}
          </span>
        )}
      </div>
      {check && <IdentityCheckPanel name={check.name} url={check.url} onRefresh={refresh} />}
      <Alert variant="info" icon="lock" title={t('verification.owners.private.title')}>
        {t('verification.owners.private.body')}
      </Alert>
      {editing && (
        <OwnerDialog
          storeId={storeId}
          owner={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * A started identity check: the code to scan, the link to copy, and the three steps on the
 * phone (152).
 *
 * @param props - The owner's name, the check's link, and how to check again.
 * @param props.name - The owner's name.
 * @param props.url - The check's link.
 * @param props.onRefresh - Reads the owners again (the result arrives from the provider).
 * @returns The panel.
 */
function IdentityCheckPanel({
  name,
  url,
  onRefresh,
}: {
  readonly name: string;
  readonly url: string;
  readonly onRefresh: () => Promise<void>;
}): React.JSX.Element {
  const { t } = useI18n<VerificationCatalog>();
  const { showToast } = useToast();
  return (
    <section className="flex flex-wrap gap-6 rounded-lg border border-border p-4">
      <QRCodeSVG
        value={url}
        size={128}
        role="img"
        aria-label={t('verification.owners.phone.qr', { name })}
        className="shrink-0 rounded-md bg-background p-2"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <h2 className="text-heading-h5">{t('verification.owners.phone.title', { name })}</h2>
        <ol className="flex list-decimal flex-col gap-1 ps-5 text-body-small">
          <li>{t('verification.owners.phone.scan')}</li>
          <li>{t('verification.owners.phone.id')}</li>
          <li>{t('verification.owners.phone.selfie')}</li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            icon="copy"
            onClick={() => {
              void navigator.clipboard.writeText(url).then(() => {
                showToast({ variant: 'success', title: t('verification.owners.phone.copied') });
              });
            }}
          >
            {t('verification.owners.phone.copy')}
          </Button>
          <Button variant="outline" icon="ext" asChild>
            <a href={url} target="_blank" rel="noopener noreferrer">
              {t('verification.owners.phone.open')}
            </a>
          </Button>
          <Button variant="ghost" icon="refresh" onClick={() => void onRefresh()}>
            {t('verification.owners.phone.refresh')}
          </Button>
        </div>
      </div>
    </section>
  );
}

/**
 * Adds or changes an owner: name as on the ID, role, share and nationality. A new name or
 * nationality starts the identity check again (the server's rule).
 *
 * @param props - The store, the owner (or `null` for a new one), and closing.
 * @param props.storeId - The store.
 * @param props.owner - The owner to change, or `null`.
 * @param props.onClose - Closes the dialog.
 * @returns The dialog.
 */
function OwnerDialog({
  storeId,
  owner,
  onClose,
}: {
  readonly storeId: string;
  readonly owner: VerificationOwner | null;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<VerificationCatalog>();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<OwnerForm>({
    fullName: owner?.fullName ?? '',
    role: owner?.role ?? 'director',
    ownershipPercent: owner ? String(owner.ownershipPercent) : '',
    nationality: owner?.nationality ?? 'JO',
  });
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (input: VerificationOwnerInput) =>
      submitVerificationOwner(storeId, owner?.id ?? null, input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: buildVerificationQueryKey(storeId, 'verification'),
      });
      onClose();
    },
    onError: (error) => {
      setProblem(
        error instanceof GraphqlRequestError && error.code === 'VALIDATION'
          ? (error.field ?? 'fullName')
          : 'save',
      );
    },
  });
  const readError = (field: keyof OwnerForm): string | undefined => {
    if (problem !== field) return undefined;
    return field === 'ownershipPercent'
      ? t('verification.owners.error.ownershipPercent')
      : t('validation.required');
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        title={t(owner ? 'verification.owners.dialog.edit' : 'verification.owners.dialog.add')}
        closeLabel={t('common.close')}
        footer={
          <Button type="submit" form="verification-owner" disabled={save.isPending}>
            {t('verification.owners.save')}
          </Button>
        }
      >
        <form
          id="verification-owner"
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const input = convertOwnerForm(form);
            if ('missing' in input) {
              setProblem(input.missing);
              return;
            }
            setProblem(null);
            save.mutate(input);
          }}
        >
          {(problem === 'save' || problem === 'owners') && (
            <Alert
              variant="destructive"
              title={t(
                problem === 'owners'
                  ? 'verification.owners.error.owners'
                  : 'verification.wizard.error.save',
              )}
            />
          )}
          <FormField label={t('verification.owners.fullName')} error={readError('fullName')}>
            <Input
              value={form.fullName}
              maxLength={200}
              autoComplete="name"
              onChange={(event) => {
                setForm({ ...form, fullName: event.target.value });
              }}
            />
          </FormField>
          <FilterSelect
            label={t('verification.owners.role')}
            className="w-full"
            value={form.role}
            onChange={(value) => {
              setForm({ ...form, role: value as OwnerForm['role'] });
            }}
            options={OWNER_ROLES.map((role) => [role, t(`verification.owners.role.${role}`)])}
          />
          <FormField label={t('verification.owners.percent')} error={readError('ownershipPercent')}>
            <Input
              inputMode="numeric"
              value={form.ownershipPercent}
              onChange={(event) => {
                setForm({ ...form, ownershipPercent: event.target.value });
              }}
            />
          </FormField>
          <FilterSelect
            label={t('verification.owners.nationality')}
            className="w-full"
            value={form.nationality}
            onChange={(value) => {
              setForm({ ...form, nationality: value });
            }}
            options={MARKET_COUNTRY_CODES.map((code) => [code, formatRegionName(locale, code)])}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
