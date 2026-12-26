/**
 * Screen 127b · A store's business verification under review (P5-04, approved design
 * `482:46063`): its figures, the documents with five-minute links and a decision on each,
 * the business and its owners, and the store's verification decision.
 * @module platform-admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { formatFileSize, formatRegionName } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  EmptyState,
  FormField,
  Skeleton,
  Textarea,
  useToast,
  type BadgeProps,
} from '@zkzok/ui';
import { useState, type ReactNode } from 'react';
import { requestPlatformGraphql } from './platform-api.ts';
import {
  APPROVE_VERIFICATION_MUTATION,
  MARK_DOCUMENT_MUTATION,
  OPEN_DOCUMENT_MUTATION,
  PLATFORM_REVIEW_QUERY,
  REJECT_VERIFICATION_MUTATION,
  START_REVIEW_MUTATION,
  type PlatformReviewDocument,
  type PlatformStoreReview,
} from './platform-documents.ts';
import type { PlatformCatalog, PlatformMessageKey } from './platform-messages.ts';
import {
  PlatformPageHeader,
  VerificationBadge,
  canReviewVerifications,
  describePlatformError,
  useStaffViewer,
} from './platform-parts.tsx';

/** The badge tone of each document status. */
const DOCUMENT_TONES: Readonly<Record<PlatformReviewDocument['status'], BadgeProps['variant']>> = {
  uploading: 'secondary',
  uploaded: 'warning',
  approved: 'success',
  rejected: 'destructive',
};

/** One reviewer action: its mutation, its variables, and the toast once done. */
interface ReviewDecision {
  readonly query: string;
  readonly variables: Record<string, unknown>;
  readonly done: PlatformMessageKey;
}

/** What a reason dialog is for: one document, or the whole verification. */
type RejectionTarget = { readonly kind: string } | 'verification';

/**
 * Tells whether a review can be verified: every document approved, and at least one owner,
 * each with their ID verified. The server checks it again.
 *
 * @param review - The review.
 * @returns True when "Verify store" applies.
 */
export function isReviewComplete(review: PlatformStoreReview): boolean {
  return (
    review.documents.length > 0 &&
    review.documents.every((document) => document.status === 'approved') &&
    review.owners.length > 0 &&
    review.owners.every((owner) => owner.identityStatus === 'verified')
  );
}

/**
 * One figure of the review's top row.
 *
 * @param props - The label, the value and the line under it.
 * @returns The card.
 */
function ReviewFigure({
  label,
  value,
  note,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly note?: string | undefined;
}): React.JSX.Element {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 pt-5">
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className="text-2xl font-semibold">{value}</span>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </CardContent>
    </Card>
  );
}

/**
 * One label and its value, on a line.
 *
 * @param props - The label and the value.
 * @returns The line.
 */
function ReviewFact({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex items-start justify-between gap-4 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-end font-medium">{children}</dd>
    </div>
  );
}

/**
 * The dialog that asks for the reason a merchant reads: rejecting a document or the
 * verification.
 *
 * @param props - What is rejected, its title, and what to do with the reason.
 * @returns The dialog.
 */
function RejectionDialog({
  title,
  description,
  busy,
  onClose,
  onConfirm,
}: {
  readonly title: string;
  readonly description: string;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (reason: string) => void;
}): React.JSX.Element {
  const { t } = useI18n<PlatformCatalog>();
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        title={title}
        description={description}
        closeLabel={t('platform.common.close')}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {t('platform.review.reason.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (!reason.trim()) {
                  setMissing(true);
                  return;
                }
                onConfirm(reason.trim());
              }}
            >
              {t('platform.review.reason.confirm')}
            </Button>
          </>
        }
      >
        <FormField
          label={t('platform.review.reason.label')}
          error={missing ? t('platform.review.reason.required') : undefined}
        >
          <Textarea
            value={reason}
            maxLength={500}
            onChange={(event) => {
              setReason(event.target.value);
              setMissing(false);
            }}
          />
        </FormField>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The review's screen.
 *
 * @param props - The store.
 * @returns The screen.
 */
export function ReviewPage({ storeId }: { readonly storeId: string }): React.JSX.Element {
  const { t, locale, formatDate } = useI18n<PlatformCatalog>();
  const viewer = useStaffViewer();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [rejecting, setRejecting] = useState<RejectionTarget | null>(null);
  const reviewKey = ['platformReview', storeId];
  const review = useQuery({
    queryKey: reviewKey,
    queryFn: async () =>
      (
        await requestPlatformGraphql<{ platformStoreReview: PlatformStoreReview }>(
          PLATFORM_REVIEW_QUERY,
          { storeId },
        )
      ).platformStoreReview,
  });
  const decide = useMutation({
    mutationFn: async (decision: ReviewDecision) => {
      const answer = await requestPlatformGraphql<Record<string, PlatformStoreReview>>(
        decision.query,
        { storeId, ...decision.variables },
      );
      const [updated] = Object.values(answer);
      if (!updated) throw new Error('empty answer');
      return updated;
    },
    onSuccess: (updated, { done }) => {
      queryClient.setQueryData(reviewKey, updated);
      setRejecting(null);
      showToast({ title: t(done), variant: 'success' });
    },
    onError: (error) => {
      showToast({ title: t(describePlatformError(error)), variant: 'error' });
      void queryClient.invalidateQueries({ queryKey: reviewKey });
    },
  });
  const openDocument = useMutation({
    mutationFn: async (kind: string) => {
      // Opened before the request, so the browser does not block it as a pop-up.
      const tab = window.open('about:blank', '_blank');
      try {
        const { openPlatformDocument } = await requestPlatformGraphql<{
          openPlatformDocument: { url: string };
        }>(OPEN_DOCUMENT_MUTATION, { storeId, kind });
        if (tab) {
          tab.opener = null;
          tab.location.href = openPlatformDocument.url;
        }
      } catch (error) {
        tab?.close();
        throw error;
      }
    },
    onError: (error) => {
      showToast({ title: t(describePlatformError(error)), variant: 'error' });
    },
  });

  if (review.isPending) return <Skeleton className="h-80" />;
  if (review.isError) {
    return <EmptyState icon="alert" title={t(describePlatformError(review.error))} />;
  }
  const current = review.data;
  const deciding = canReviewVerifications(viewer);
  const inReview = current.status === 'inReview';
  const approved = current.documents.filter((document) => document.status === 'approved').length;
  const verifiedOwners = current.owners.filter(
    (owner) => owner.identityStatus === 'verified',
  ).length;
  const renderDocumentLabel = (kind: string) =>
    t(`platform.review.document.${kind}` as PlatformMessageKey);
  const { business } = current;
  const rejectingDocument = rejecting !== null && rejecting !== 'verification' ? rejecting : null;

  return (
    <>
      <Link
        to="/merchants/$accountId"
        params={{ accountId: current.accountId }}
        className="text-sm text-muted-foreground hover:underline"
      >
        {t('platform.review.back', { name: current.accountName })}
      </Link>
      <PlatformPageHeader
        title={
          <>
            {current.accountName}
            <VerificationBadge status={current.status} prefix="KYB · " />
          </>
        }
        description={current.storeName}
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <ReviewFigure
          label={t('platform.review.stat.status')}
          value={t(`platform.verification.${current.status}` as PlatformMessageKey)}
          note={
            current.submittedAt
              ? t('platform.review.stat.submitted', {
                  date: formatDate(new Date(current.submittedAt), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                })
              : t('platform.review.stat.notSubmitted')
          }
        />
        <ReviewFigure
          label={t('platform.review.stat.orders')}
          value={
            current.orderLimit === null
              ? current.ordersThisMonth
              : `${String(current.ordersThisMonth)} / ${String(current.orderLimit)}`
          }
          note={t(
            current.orderLimit === null
              ? 'platform.review.stat.ordersNoLimit'
              : 'platform.review.stat.ordersLimit',
          )}
        />
        <ReviewFigure
          label={t('platform.review.stat.documents')}
          value={t('platform.review.stat.documentsValue', {
            approved,
            total: current.documents.length,
          })}
        />
        <ReviewFigure
          label={t('platform.review.stat.owners')}
          value={t('platform.review.stat.ownersValue', {
            verified: verifiedOwners,
            total: current.owners.length,
          })}
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title={t('platform.review.documents.title')}>
              <Badge variant="secondary" className="self-start">
                {t('platform.review.documents.private')}
              </Badge>
            </CardHeader>
            <CardContent>
              {current.documents.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('platform.review.documents.empty')}
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {current.documents.map((document) => (
                    <li key={document.kind} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="font-medium">{renderDocumentLabel(document.kind)}</span>
                        <span className="text-xs text-muted-foreground">
                          {document.status === 'rejected' && document.rejectionReason
                            ? t('platform.review.documents.rejected', {
                                reason: document.rejectionReason,
                              })
                            : t('platform.review.documents.meta', {
                                file: document.fileName,
                                size: formatFileSize(locale, document.byteSize),
                              })}
                        </span>
                      </div>
                      {deciding && document.status !== 'uploading' ? (
                        <Button
                          variant="outline"
                          aria-label={`${t('platform.review.documents.view')} · ${renderDocumentLabel(document.kind)}`}
                          disabled={openDocument.isPending}
                          onClick={() => {
                            openDocument.mutate(document.kind);
                          }}
                        >
                          {t('platform.review.documents.view')}
                        </Button>
                      ) : null}
                      {deciding && inReview && document.status === 'uploaded' ? (
                        <>
                          <Button
                            variant="outline"
                            aria-label={`${t('platform.review.documents.reject')} · ${renderDocumentLabel(document.kind)}`}
                            onClick={() => {
                              setRejecting({ kind: document.kind });
                            }}
                          >
                            {t('platform.review.documents.reject')}
                          </Button>
                          <Button
                            aria-label={`${t('platform.review.documents.approve')} · ${renderDocumentLabel(document.kind)}`}
                            disabled={decide.isPending}
                            onClick={() => {
                              decide.mutate({
                                query: MARK_DOCUMENT_MUTATION,
                                variables: { kind: document.kind, approved: true },
                                done: 'platform.review.toast.approved',
                              });
                            }}
                          >
                            {t('platform.review.documents.approve')}
                          </Button>
                        </>
                      ) : null}
                      <Badge variant={DOCUMENT_TONES[document.status]}>
                        {t(`platform.review.documents.status.${document.status}`)}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader title={t('platform.review.business.title')} />
            <CardContent className="flex flex-col gap-4">
              <dl className="flex flex-col gap-3">
                <ReviewFact label={t('platform.review.business.legalName')}>
                  {business.legalName ?? t('platform.common.none')}
                </ReviewFact>
                <ReviewFact label={t('platform.review.business.type')}>
                  {[
                    business.businessType
                      ? t(
                          `platform.review.businessType.${business.businessType}` as PlatformMessageKey,
                        )
                      : t('platform.common.none'),
                    business.country ? formatRegionName(locale, business.country) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </ReviewFact>
                <ReviewFact label={t('platform.review.business.registrationNumber')}>
                  {business.registrationNumber ?? t('platform.common.none')}
                </ReviewFact>
                <ReviewFact label={t('platform.review.business.taxNumber')}>
                  {business.taxNumber ?? t('platform.common.none')}
                </ReviewFact>
                <ReviewFact label={t('platform.review.business.incorporatedOn')}>
                  {business.incorporatedOn
                    ? formatDate(new Date(`${business.incorporatedOn}T00:00:00Z`), {
                        dateStyle: 'medium',
                        timeZone: 'UTC',
                      })
                    : t('platform.common.none')}
                </ReviewFact>
                <ReviewFact label={t('platform.review.business.registeredAddress')}>
                  {business.registeredAddress ?? t('platform.common.none')}
                </ReviewFact>
                <ReviewFact label={t('platform.review.business.industry')}>
                  {[
                    business.industry,
                    business.monthlySales
                      ? t(`platform.review.sales.${business.monthlySales}` as PlatformMessageKey)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || t('platform.common.none')}
                </ReviewFact>
              </dl>
              {current.owners.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('platform.review.owners.empty')}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {current.owners.map((owner) => (
                    <li key={owner.id} className="rounded-lg border border-border bg-muted p-3">
                      <span className="block text-xs text-muted-foreground">
                        {t('platform.review.owner.meta', {
                          role: t(`platform.review.owner.${owner.role}` as PlatformMessageKey),
                          percent: owner.ownershipPercent,
                          nationality: formatRegionName(locale, owner.nationality),
                          identity: t(
                            `platform.review.identity.${owner.identityStatus}` as PlatformMessageKey,
                          ),
                        })}
                      </span>
                      <span className="font-medium">{owner.fullName}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title={t('platform.review.account.title')} />
            <CardContent>
              <dl className="flex flex-col gap-3">
                <ReviewFact label={t('platform.review.account.owner')}>
                  {current.accountName}
                </ReviewFact>
                <ReviewFact label={t('platform.review.account.status')}>
                  <VerificationBadge status={current.status} />
                </ReviewFact>
                <ReviewFact label={t('platform.review.account.bank')}>
                  {current.ibanMasked
                    ? [current.bankName, current.ibanMasked].filter(Boolean).join(' · ')
                    : t('platform.review.account.noBank')}
                </ReviewFact>
                <ReviewFact label={t('platform.review.account.store')}>
                  {current.storeName}
                </ReviewFact>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader
              title={t('platform.review.decision.title')}
              description={t('platform.review.decision.description')}
            />
            <CardContent className="flex flex-col items-start gap-3">
              {current.status === 'verified' && current.verifiedAt ? (
                <Alert
                  variant="success"
                  title={t('platform.review.decision.verified', {
                    date: formatDate(new Date(current.verifiedAt)),
                  })}
                />
              ) : null}
              {current.status === 'rejected' && current.reviewNote ? (
                <Alert
                  variant="destructive"
                  title={t('platform.review.decision.rejectedNote', { reason: current.reviewNote })}
                />
              ) : null}
              {!deciding ? (
                <p className="text-sm text-muted-foreground">
                  {t('platform.review.decision.readOnly')}
                </p>
              ) : current.status === 'submitted' ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    {t('platform.review.decision.startHint')}
                  </p>
                  <Button
                    disabled={decide.isPending}
                    onClick={() => {
                      decide.mutate({
                        query: START_REVIEW_MUTATION,
                        variables: {},
                        done: 'platform.review.toast.started',
                      });
                    }}
                  >
                    {t('platform.review.decision.start')}
                  </Button>
                </>
              ) : inReview ? (
                <>
                  <Button
                    disabled={decide.isPending || !isReviewComplete(current)}
                    onClick={() => {
                      decide.mutate({
                        query: APPROVE_VERIFICATION_MUTATION,
                        variables: {},
                        done: 'platform.review.toast.verified',
                      });
                    }}
                  >
                    {t('platform.review.decision.approve')}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setRejecting('verification');
                    }}
                  >
                    {t('platform.review.decision.reject')}
                  </Button>
                </>
              ) : null}
            </CardContent>
          </Card>
          <Alert variant="info" icon="lock" title={t('platform.review.privacy.title')}>
            {t('platform.review.privacy.description')}
          </Alert>
        </div>
      </div>
      {rejecting === 'verification' ? (
        <RejectionDialog
          title={t('platform.review.rejectVerification.title')}
          description={t('platform.review.rejectVerification.description')}
          busy={decide.isPending}
          onClose={() => {
            setRejecting(null);
          }}
          onConfirm={(reason) => {
            decide.mutate({
              query: REJECT_VERIFICATION_MUTATION,
              variables: { reason },
              done: 'platform.review.toast.verificationRejected',
            });
          }}
        />
      ) : rejectingDocument ? (
        <RejectionDialog
          title={t('platform.review.rejectDocument.title', {
            document: renderDocumentLabel(rejectingDocument.kind),
          })}
          description={t('platform.review.rejectDocument.description')}
          busy={decide.isPending}
          onClose={() => {
            setRejecting(null);
          }}
          onConfirm={(reason) => {
            decide.mutate({
              query: MARK_DOCUMENT_MUTATION,
              variables: { kind: rejectingDocument.kind, approved: false, reason },
              done: 'platform.review.toast.rejected',
            });
          }}
        />
      ) : null}
    </>
  );
}
