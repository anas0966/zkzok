/**
 * Screen 138 · The platform's audit log (P5-04): every action by platform staff, newest
 * first, searched by target, staff or reason and filtered by action. It cannot be edited.
 * @module platform-admin
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import {
  Avatar,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  readInitials,
} from '@zkzok/ui';
import { useDeferredValue, useState } from 'react';
import { requestPlatformGraphql } from './platform-api.ts';
import {
  PLATFORM_AUDIT_QUERY,
  type PlatformAuditLine,
  type PlatformListPage,
} from './platform-documents.ts';
import type { PlatformCatalog, PlatformMessageKey } from './platform-messages.ts';
import { PlatformPageHeader, PlatformPager } from './platform-parts.tsx';

/** The log's actions, as the API records them. */
export const PLATFORM_AUDIT_ACTIONS = [
  'verification.reviewStarted',
  'verification.documentViewed',
  'verification.documentApproved',
  'verification.documentRejected',
  'verification.approved',
  'verification.rejected',
  'staff.added',
  'staff.suspended',
  'billing.planDraftSaved',
  'billing.planPublished',
] as const;

/** The filter's value for every action. */
const ALL_ACTIONS = 'all';

/**
 * Turns a recorded action into the filter's GraphQL enum value (`.` becomes `_`).
 *
 * @param action - The action, e.g. `verification.approved`.
 * @returns The enum value, e.g. `verification_approved`.
 */
export function convertAuditActionToEnum(action: string): string {
  return action.replace('.', '_');
}

/**
 * The audit log's screen.
 *
 * @returns The screen.
 */
export function AuditPage(): React.JSX.Element {
  const { t, formatDate } = useI18n<PlatformCatalog>();
  const [search, setSearch] = useState('');
  const [action, setAction] = useState<string>(ALL_ACTIONS);
  const [page, setPage] = useState(1);
  const deferredSearch = useDeferredValue(search.trim());
  const log = useQuery({
    queryKey: ['platformAudit', deferredSearch, action, page],
    queryFn: async () =>
      (
        await requestPlatformGraphql<{ platformAuditEvents: PlatformListPage<PlatformAuditLine> }>(
          PLATFORM_AUDIT_QUERY,
          {
            search: deferredSearch || null,
            action: action === ALL_ACTIONS ? null : convertAuditActionToEnum(action),
            page,
          },
        )
      ).platformAuditEvents,
    placeholderData: keepPreviousData,
  });
  const renderActionLabel = (name: string) =>
    t(`platform.audit.action.${name}` as PlatformMessageKey);
  return (
    <>
      <PlatformPageHeader
        title={t('platform.audit.title')}
        description={t('platform.audit.description')}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Input
          type="search"
          className="max-w-sm"
          aria-label={t('platform.audit.search')}
          placeholder={t('platform.audit.search')}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
        <Select
          value={action}
          onValueChange={(value) => {
            setAction(value);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-60" aria-label={t('platform.audit.column.action')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_ACTIONS}>{t('platform.audit.allActions')}</SelectItem>
            {PLATFORM_AUDIT_ACTIONS.map((name) => (
              <SelectItem key={name} value={name}>
                {renderActionLabel(name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {log.isPending ? (
        <Skeleton className="h-40" />
      ) : log.isError ? (
        <EmptyState icon="alert" title={t('platform.error.generic')} />
      ) : log.data.rows.length === 0 ? (
        <EmptyState icon="search" title={t('platform.audit.empty')} />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('platform.audit.column.when')}</TableHead>
                <TableHead>{t('platform.audit.column.staff')}</TableHead>
                <TableHead>{t('platform.audit.column.action')}</TableHead>
                <TableHead>{t('platform.audit.column.target')}</TableHead>
                <TableHead>{t('platform.audit.column.reason')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {log.data.rows.map((line) => {
                const staff = line.staffName ?? t('platform.audit.serverCommand');
                return (
                  <TableRow key={line.id}>
                    <TableCell>
                      {formatDate(new Date(line.createdAt), {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </TableCell>
                    <TableCell>
                      <span className="flex items-center gap-2">
                        <Avatar initials={readInitials(staff)} size="sm" />
                        {staff}
                      </span>
                    </TableCell>
                    <TableCell
                      className={
                        line.action.endsWith('Rejected') ||
                        line.action.endsWith('.rejected') ||
                        line.action === 'staff.suspended'
                          ? 'text-destructive'
                          : 'font-medium'
                      }
                    >
                      {renderActionLabel(line.action)}
                    </TableCell>
                    <TableCell>{line.targetLabel}</TableCell>
                    <TableCell>{line.reason ?? t('platform.common.none')}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <PlatformPager
            page={page}
            total={log.data.total}
            pageSize={log.data.pageSize}
            onPageChange={setPage}
          />
        </>
      )}
    </>
  );
}
