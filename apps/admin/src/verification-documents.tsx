/**
 * A verification document's row (P5-03b), shared by the documents step (153), the bank step's
 * letter (154) and the documents to fix (157): its name, its state (uploaded, approved, or
 * rejected with the reviewer's reason), and its upload or replacement to private storage.
 * @module admin
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { formatFileSize } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import { Badge, Button, Icon, mergeClassNames, useToast } from '@zkzok/ui';
import { useRef, useState } from 'react';
import { GraphqlRequestError } from './graphql-client.ts';
import type { VerificationCatalog } from './messages.ts';
import {
  buildVerificationQueryKey,
  submitVerificationDocument,
  type VerificationDocumentKind,
  type VerificationDocumentRecord,
} from './verification-api.ts';

/** The files a document may be. */
const DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/**
 * Finds a verification's document of a kind, once its upload was confirmed (one still
 * uploading counts as none).
 *
 * @param documents - The verification's documents.
 * @param kind - The kind.
 * @returns The document, or `null`.
 */
export function findVerificationDocument(
  documents: readonly VerificationDocumentRecord[],
  kind: VerificationDocumentKind,
): VerificationDocumentRecord | null {
  return (
    documents.find((document) => document.kind === kind && document.status !== 'uploading') ?? null
  );
}

/**
 * A document's row: its state and its upload. An approved document stays as it is.
 *
 * @param props - The store, the kind, its document, and how it shows.
 * @param props.storeId - The store.
 * @param props.kind - The document's kind.
 * @param props.document - Its confirmed document, or `null` before any.
 * @param props.canEdit - Whether the member has settings: edit.
 * @param props.optional - Whether the verification goes without it.
 * @returns The row.
 */
export function VerificationDocumentRow({
  storeId,
  kind,
  document,
  canEdit,
  optional = false,
}: {
  readonly storeId: string;
  readonly kind: VerificationDocumentKind;
  readonly document: VerificationDocumentRecord | null;
  readonly canEdit: boolean;
  readonly optional?: boolean;
}): React.JSX.Element {
  const { t, locale } = useI18n<VerificationCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [share, setShare] = useState(0);
  const name = t(`verification.document.${kind}`);
  const title = optional ? t('verification.document.optional', { name }) : name;
  const rejected = document?.status === 'rejected';
  const upload = useMutation({
    mutationFn: (file: File) => submitVerificationDocument(storeId, kind, file, setShare),
    onSuccess: async () => {
      showToast({
        variant: 'success',
        title: t(rejected ? 'verification.fix.replaced' : 'verification.document.uploaded'),
      });
      await queryClient.invalidateQueries({
        queryKey: buildVerificationQueryKey(storeId, 'verification'),
      });
    },
    onError: (error) => {
      const invalid =
        error instanceof GraphqlRequestError &&
        (error.code === 'INVALID_FILE' || error.code === 'VALIDATION');
      showToast({
        variant: 'error',
        title: t(invalid ? 'verification.error.invalidFile' : 'verification.error.upload'),
      });
    },
  });
  const detail = upload.isPending
    ? t('verification.fix.replacing', {
        percent: new Intl.NumberFormat(locale, { style: 'percent' }).format(share),
      })
    : rejected
      ? t('verification.fix.rejected', { reason: document.rejectionReason ?? '' })
      : document
        ? t('verification.document.file', {
            name: document.fileName,
            size: formatFileSize(locale, document.byteSize),
          })
        : t('verification.fix.formats');
  return (
    <div
      className={mergeClassNames(
        'flex flex-wrap items-center gap-3 rounded-md border p-3',
        rejected ? 'border-destructive' : 'border-border',
      )}
    >
      <Icon name="file" size={18} className="shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-body-semibold">{title}</span>
        <span
          className={mergeClassNames(
            'text-body-small',
            rejected ? 'text-destructive' : 'text-muted-foreground',
          )}
          dir="auto"
        >
          {detail}
        </span>
      </div>
      {document && !rejected && (
        <Badge variant="success" icon="check">
          {t(
            document.status === 'approved'
              ? 'verification.document.approved'
              : 'verification.document.uploaded',
          )}
        </Badge>
      )}
      {canEdit && document?.status !== 'approved' && (
        <>
          <input
            ref={input}
            type="file"
            accept={DOCUMENT_ACCEPT}
            className="hidden"
            aria-label={
              document
                ? `${t('verification.fix.replace')} ${name}`
                : t('verification.document.upload', { name })
            }
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload.mutate(file);
              event.target.value = '';
            }}
          />
          <Button
            variant="outline"
            icon="upload"
            disabled={upload.isPending}
            onClick={() => input.current?.click()}
          >
            {t(document ? 'verification.fix.replace' : 'verification.document.uploadShort')}
          </Button>
        </>
      )}
    </div>
  );
}
