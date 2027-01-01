/**
 * What the platform admin's screens share (P5-04): the signed-in staff member, error
 * messages, the verification badge, page headers and the pager.
 * @module platform-admin
 */
import { useI18n } from '@zkzok/i18n/react';
import { Badge, Button, type BadgeProps } from '@zkzok/ui';
import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PLATFORM_VIEWER_QUERY, type PlatformViewer } from './platform-documents.ts';
import { PlatformRequestError, requestPlatformGraphql } from './platform-api.ts';
import type { PlatformCatalog, PlatformMessageKey } from './platform-messages.ts';

/** The cache key of the signed-in staff member. */
export const STAFF_VIEWER_KEY = ['platformViewer'] as const;

/**
 * Reads the signed-in staff member.
 *
 * @returns The query: the staff member, or a `PlatformRequestError` (`UNAUTHENTICATED`,
 *   `FORBIDDEN`).
 */
export function useStaffViewerQuery(): ReturnType<typeof useQuery<PlatformViewer>> {
  return useQuery({
    queryKey: STAFF_VIEWER_KEY,
    queryFn: async () =>
      (await requestPlatformGraphql<{ platformViewer: PlatformViewer }>(PLATFORM_VIEWER_QUERY))
        .platformViewer,
    retry: false,
  });
}

/** The signed-in staff member, given by the shell to the screens. */
export const StaffViewerContext = createContext<PlatformViewer | null>(null);

/**
 * Reads the signed-in staff member inside the shell.
 *
 * @returns The staff member.
 * @throws Error outside the shell.
 */
export function useStaffViewer(): PlatformViewer {
  const viewer = useContext(StaffViewerContext);
  if (!viewer) throw new Error('useStaffViewer needs the platform shell.');
  return viewer;
}

/**
 * Tells whether a role changes the plans' prices and limits (ops and finance; risk reads only).
 *
 * @param viewer - The staff member.
 * @returns True when they may.
 */
export function canChangePricing(viewer: PlatformViewer): boolean {
  return viewer.role === 'ops' || viewer.role === 'finance';
}

/**
 * Tells whether a role decides on verifications (ops and risk; finance reads only).
 *
 * @param viewer - The staff member.
 * @returns True when they may decide.
 */
export function canReviewVerifications(viewer: PlatformViewer): boolean {
  return viewer.role === 'ops' || viewer.role === 'risk';
}

/**
 * Picks the message for a failed request.
 *
 * @param error - What the request threw.
 * @returns The message key.
 */
export function describePlatformError(error: unknown): PlatformMessageKey {
  const code = error instanceof PlatformRequestError ? error.code : '';
  if (code === 'FORBIDDEN') return 'platform.error.forbidden';
  if (code === 'INVALID_STATE') return 'platform.error.invalidState';
  if (code === 'INCOMPLETE') return 'platform.error.incomplete';
  return 'platform.error.generic';
}

/** The badge tone of each verification status. */
const VERIFICATION_TONES: Readonly<Record<string, BadgeProps['variant']>> = {
  draft: 'secondary',
  submitted: 'info',
  inReview: 'warning',
  actionNeeded: 'warning',
  verified: 'success',
  rejected: 'destructive',
};

/**
 * Shows a verification status as a badge.
 *
 * @param props - The status, and an optional prefix such as `KYB · `.
 * @returns The badge.
 */
export function VerificationBadge({
  status,
  prefix = '',
}: {
  readonly status: string;
  readonly prefix?: string;
}): React.JSX.Element {
  const { t } = useI18n<PlatformCatalog>();
  const key = `platform.verification.${status}` as PlatformMessageKey;
  return (
    <Badge variant={VERIFICATION_TONES[status] ?? 'secondary'}>
      {prefix}
      {t(key)}
    </Badge>
  );
}

/**
 * A screen's title row: the title, a line under it, and actions at the end.
 *
 * @param props - The title, the line and the actions.
 * @returns The header.
 */
export function PlatformPageHeader({
  title,
  description,
  children,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly children?: ReactNode;
}): React.JSX.Element {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">{title}</h1>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </header>
  );
}

/**
 * The previous and next buttons of a list, with the page it is on.
 *
 * @param props - The page, the total rows, the page size and the change.
 * @returns The pager, or nothing for a single page.
 */
export function PlatformPager({
  page,
  total,
  pageSize,
  onPageChange,
}: {
  readonly page: number;
  readonly total: number;
  readonly pageSize: number;
  readonly onPageChange: (page: number) => void;
}): React.JSX.Element | null {
  const { t } = useI18n<PlatformCatalog>();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center justify-end gap-2 text-sm">
      <span className="text-muted-foreground">{t('platform.common.page', { page, pages })}</span>
      <Button
        variant="outline"
        disabled={page <= 1}
        onClick={() => {
          onPageChange(page - 1);
        }}
      >
        {t('platform.common.previous')}
      </Button>
      <Button
        variant="outline"
        disabled={page >= pages}
        onClick={() => {
          onPageChange(page + 1);
        }}
      >
        {t('platform.common.next')}
      </Button>
    </nav>
  );
}

/**
 * Names a plan in the current language; an unknown plan keeps its id.
 *
 * @param t - The translator.
 * @param plan - The plan's id, e.g. `pro`.
 * @returns Its name.
 */
export function formatPlanName(t: (key: PlatformMessageKey) => string, plan: string): string {
  return ['basic', 'pro', 'advanced', 'pause'].includes(plan)
    ? t(`platform.plan.${plan}` as PlatformMessageKey)
    : plan;
}
