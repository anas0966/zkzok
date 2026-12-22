/**
 * The domains screen (Figma 46, P3-08b, ADR-0026): the store's free address and own domains
 * with their type (primary, redirecting to it, connecting, free address) and certificate;
 * connecting a domain in a dialog; for each domain still connecting, the DNS records to add
 * with what the last check found, its step, and "Verify now"; making a domain primary and
 * removing one; sender email authentication for the primary custom domain (P4-02c). Those
 * who may only view see it all without the actions.
 * @module admin
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  Icon,
  IconButton,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { buildProductQueryKey } from './catalog-shared.tsx';
import {
  buildDomainsQueryKey,
  submitDomainRemoval,
  requestDomainCheck,
  requestSenderDomainCheck,
  requestStoreDomains,
  submitPrimaryDomain,
  submitStoreDomain,
  type SenderDomainRecord,
  type StoreDomainRecord,
} from './domains-api.ts';
import { GraphqlRequestError } from './graphql-client.ts';
import { ListStates } from './list-screen.tsx';
import { loadDomainsCatalog, type DomainsCatalog } from './messages.ts';
import { ConfirmDialog } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './products-page.tsx';
import { StoreSettingsLayout } from './store-settings-nav.tsx';

/** What a row of the table is: the store's free address, or one of its own domains. */
type DomainRow =
  | { readonly kind: 'free'; readonly id: string; readonly hostname: string }
  | {
      readonly kind: 'own';
      readonly id: string;
      readonly hostname: string;
      readonly domain: StoreDomainRecord;
    };

/** A row's type as the table shows it. */
export type DomainType = 'primary' | 'redirects' | 'connecting' | 'free';

/**
 * Tells a row's type: the primary address, an address leading to it, a domain still
 * connecting, or the free address while another is primary.
 *
 * @param row - The free address, or an own domain.
 * @param primaryHost - The store's primary host.
 * @returns The type.
 */
export function readDomainType(
  row: { readonly hostname: string; readonly status?: string },
  primaryHost: string,
): DomainType {
  if (row.status === 'pending') return 'connecting';
  if (row.hostname === primaryHost) return 'primary';
  return row.status === undefined ? 'free' : 'redirects';
}

/**
 * Tells which of the three steps a connecting domain is at: proving ownership, pointing it
 * to the store, then the certificate.
 *
 * @param domain - The domain.
 * @returns 1, 2 or 3.
 */
export function readDomainStep(domain: Pick<StoreDomainRecord, 'records'>): 1 | 2 | 3 {
  const isFound = (purpose: string) =>
    domain.records.every((record) => record.purpose !== purpose || record.state === 'found');
  if (!isFound('ownership')) return 1;
  return isFound('routing') ? 3 : 2;
}

/**
 * Reads why a domain was refused, as one of the screen's messages.
 *
 * @param error - What the request threw.
 * @returns The message key's last part.
 */
function readConnectError(
  error: unknown,
): 'invalid' | 'suffix' | 'platform' | 'taken' | 'limit' | 'save' {
  if (!(error instanceof GraphqlRequestError)) return 'save';
  if (error.code === 'DOMAIN_TAKEN') return 'taken';
  if (error.code === 'LIMIT_REACHED') return 'limit';
  if (error.code === 'VALIDATION') {
    const problem = error.field?.split('.')[1];
    return problem === 'suffix' || problem === 'platform' ? problem : 'invalid';
  }
  return 'save';
}

/**
 * Screen 46 with its messages.
 *
 * @returns The page.
 */
export function DomainsPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadDomainsCatalog}>
      <DomainSettings />
    </I18nScope>
  );
}

/**
 * The domains page.
 *
 * @returns The page.
 */
function DomainSettings(): React.JSX.Element {
  const { t } = useI18n<DomainsCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [connecting, setConnecting] = useState(false);
  const [removing, setRemoving] = useState<StoreDomainRecord | null>(null);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const key = buildDomainsQueryKey(storeId);
  const list = useQuery({ queryKey: key, queryFn: () => requestStoreDomains(storeId) });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: key });
    await queryClient.invalidateQueries({ queryKey: buildProductQueryKey(storeId, 'store') });
  };
  const makePrimary = useMutation({
    mutationFn: (domain: { id: string | null; hostname: string }) =>
      submitPrimaryDomain(storeId, domain.id),
    onSuccess: async (hostname) => {
      showToast({
        variant: 'success',
        title: t('admin.domains.primaryChanged', { name: hostname }),
      });
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.domains.error.save') });
    },
  });
  const remove = useMutation({
    mutationFn: (domain: StoreDomainRecord) => submitDomainRemoval(storeId, domain.id),
    onSuccess: async (_done, domain) => {
      showToast({
        variant: 'success',
        title: t('admin.domains.removed', { name: domain.hostname }),
      });
      setRemoving(null);
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.domains.error.save') });
    },
  });

  const addresses = list.data;
  const rows: DomainRow[] = addresses
    ? [
        ...addresses.domains.map((domain) => ({
          kind: 'own' as const,
          id: domain.id,
          hostname: domain.hostname,
          domain,
        })),
        { kind: 'free' as const, id: 'free', hostname: addresses.freeHost },
      ]
    : [];
  const pending = addresses?.domains.filter((domain) => domain.status === 'pending') ?? [];

  /**
   * The actions menu of a row.
   *
   * @param row - The row.
   * @param type - Its type.
   * @returns The menu, or nothing when no action applies.
   */
  const renderRowMenu = (row: DomainRow, type: DomainType): React.JSX.Element | null => {
    if (!canEdit) return null;
    const canBePrimary = type === 'redirects' || type === 'free';
    if (row.kind === 'free' && !canBePrimary) return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            icon="more"
            variant="ghost"
            label={t('admin.domains.actions', { name: row.hostname })}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canBePrimary && (
            <DropdownMenuItem
              icon="check"
              onSelect={() => {
                makePrimary.mutate({
                  id: row.kind === 'own' ? row.id : null,
                  hostname: row.hostname,
                });
              }}
            >
              {t('admin.domains.makePrimary')}
            </DropdownMenuItem>
          )}
          {type === 'connecting' && (
            <DropdownMenuItem
              icon="info"
              onSelect={() => {
                document.getElementById(`domain-setup-${row.id}`)?.scrollIntoView();
              }}
            >
              {t('admin.domains.showSetup')}
            </DropdownMenuItem>
          )}
          {row.kind === 'own' && (
            <DropdownMenuItem
              icon="trash"
              destructive
              onSelect={() => {
                setRemoving(row.domain);
              }}
            >
              {t('admin.domains.remove')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  return (
    <StoreSettingsLayout storeId={storeId}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('admin.domains.title')}</h1>
          <p className="text-body-default text-muted-foreground">
            {t('admin.domains.description', { store: store.data?.name ?? '' })}
          </p>
        </div>
        {canEdit && (
          <Button
            icon="link"
            onClick={() => {
              setConnecting(true);
            }}
          >
            {t('admin.domains.connect')}
          </Button>
        )}
      </header>
      {store.data && !canEdit && <Alert variant="info" title={t('admin.domains.readOnly')} />}

      {/* Never empty: the free address is always there. */}
      <ListStates
        messages="admin.domains"
        failed={Boolean(list.error)}
        loaded={addresses !== undefined}
        empty={false}
        emptyIcon="globe"
        onRetry={() => {
          void list.refetch();
        }}
      >
        <Card>
          <CardContent className="pt-2">
            <Table label={t('admin.domains.title')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('admin.domains.column.domain')}</TableHead>
                  <TableHead>{t('admin.domains.column.type')}</TableHead>
                  <TableHead>{t('admin.domains.column.ssl')}</TableHead>
                  <TableHead className="w-12">
                    <span className="sr-only">{t('admin.domains.actions', { name: '' })}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const type = readDomainType(
                    row.kind === 'own'
                      ? { hostname: row.hostname, status: row.domain.status }
                      : { hostname: row.hostname },
                    addresses?.primaryHost ?? '',
                  );
                  const ssl = row.kind === 'own' ? row.domain.sslStatus : 'active';
                  return (
                    <TableRow key={row.id}>
                      <TableCell>
                        <span className="flex items-center gap-2">
                          <Icon name="globe" size={16} className="text-muted-foreground" />
                          <span dir="ltr">{row.hostname}</span>
                        </span>
                      </TableCell>
                      <TableCell>
                        <DomainTypeBadge type={type} />
                      </TableCell>
                      <TableCell>
                        {ssl === 'active' ? (
                          <Badge variant="success" icon="lock">
                            {t('admin.domains.ssl.active')}
                          </Badge>
                        ) : (
                          <Badge variant="outline">
                            {t(
                              ssl === 'failed'
                                ? 'admin.domains.ssl.failed'
                                : 'admin.domains.ssl.pending',
                            )}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>{renderRowMenu(row, type)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        {pending.map((domain) => (
          <DomainSetupCard key={domain.id} storeId={storeId} domain={domain} canEdit={canEdit} />
        ))}
        {list.data?.sender && (
          <SenderEmailCard storeId={storeId} sender={list.data.sender} canEdit={canEdit} />
        )}
      </ListStates>

      <ConnectDomainDialog
        storeId={storeId}
        open={connecting}
        onOpenChange={setConnecting}
        onConnected={refresh}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={t('admin.domains.removeDialog.title', { name: removing?.hostname ?? '' })}
        description={t('admin.domains.removeDialog.body')}
        confirmLabel={t('admin.domains.removeDialog.confirm')}
        pending={remove.isPending}
        onConfirm={() => {
          if (removing) remove.mutate(removing);
        }}
      />
    </StoreSettingsLayout>
  );
}

/**
 * A row's type, as a badge.
 *
 * @param props - The type.
 * @param props.type - Primary, redirecting, connecting or free.
 * @returns The badge.
 */
function DomainTypeBadge({ type }: { readonly type: DomainType }): React.JSX.Element {
  const { t } = useI18n<DomainsCatalog>();
  if (type === 'primary') return <Badge variant="default">{t('admin.domains.type.primary')}</Badge>;
  if (type === 'connecting') {
    return (
      <Badge variant="warning" icon="clock">
        {t('admin.domains.type.connecting')}
      </Badge>
    );
  }
  return (
    <Badge variant={type === 'free' ? 'secondary' : 'outline'}>
      {t(type === 'free' ? 'admin.domains.type.free' : 'admin.domains.type.redirects')}
    </Badge>
  );
}

/**
 * "Finish connecting": a connecting domain's records with what the last check found, its
 * step, a copy button per value, and "Verify now".
 *
 * @param props - The store, the domain and whether the person may check it.
 * @param props.storeId - The store.
 * @param props.domain - The domain.
 * @param props.canEdit - Whether the person may ask for a check.
 * @returns The card.
 */
function DomainSetupCard({
  storeId,
  domain,
  canEdit,
}: {
  readonly storeId: string;
  readonly domain: StoreDomainRecord;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t } = useI18n<DomainsCatalog>();
  const verify = useRecordsCheck(
    storeId,
    () => requestDomainCheck(storeId, domain.id),
    (checked) =>
      checked.status === 'active'
        ? { done: true, title: t('admin.domains.setup.connected', { name: checked.hostname }) }
        : { done: false, title: t('admin.domains.setup.stillWaiting') },
  );
  return (
    <Card id={`domain-setup-${domain.id}`}>
      <CardHeader
        title={t('admin.domains.setup.title', { name: domain.hostname })}
        description={t('admin.domains.setup.description')}
      >
        <Badge variant="outline" className="self-start">
          {t('admin.domains.setup.step', { step: readDomainStep(domain) })}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <DnsRecordsTable
          label={t('admin.domains.setup.records', { name: domain.hostname })}
          records={domain.records}
          headings={{
            type: t('admin.domains.setup.column.type'),
            name: t('admin.domains.setup.column.name'),
          }}
          stateLabels={{
            found: t('admin.domains.setup.state.found'),
            missing: t('admin.domains.setup.state.missing'),
          }}
        />
        <p className="flex items-start gap-2 text-body-small text-muted-foreground">
          <Icon name="info" size={16} className="mt-0.5 shrink-0" />
          {t('admin.domains.setup.note')}
        </p>
        {canEdit && <VerifyNowButton check={verify} />}
      </CardContent>
    </Card>
  );
}

/**
 * The "Verify now" mutation of a records card: asks the API to check, says the outcome in a
 * toast (or that there were too many checks), and refreshes the domains.
 *
 * @param storeId - The store.
 * @param request - The check.
 * @param describe - The outcome's toast: whether it is done, and its title.
 * @returns The mutation.
 * @see VerifyNowButton - starts it.
 */
function useRecordsCheck<T>(
  storeId: string,
  request: () => Promise<T>,
  describe: (checked: T) => { readonly done: boolean; readonly title: string },
): UseMutationResult<T, Error, void> {
  const { t } = useI18n<DomainsCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  return useMutation({
    mutationFn: request,
    onSuccess: async (checked) => {
      const outcome = describe(checked);
      showToast({ variant: outcome.done ? 'success' : 'info', title: outcome.title });
      await queryClient.invalidateQueries({ queryKey: buildDomainsQueryKey(storeId) });
    },
    onError: (error) => {
      showToast({
        variant: 'error',
        title: t(
          error instanceof GraphqlRequestError && error.code === 'RATE_LIMITED'
            ? 'admin.domains.error.rateLimited'
            : 'admin.domains.error.save',
        ),
      });
    },
  });
}

/**
 * The records cards' "Verify now" button, disabled while a check runs.
 *
 * @param props - The check.
 * @param props.check - From `useRecordsCheck`.
 * @returns The button.
 */
function VerifyNowButton({
  check,
}: {
  readonly check: { readonly isPending: boolean; readonly mutate: () => void };
}): React.JSX.Element {
  const { t } = useI18n<DomainsCatalog>();
  return (
    <Button
      icon="refresh"
      className="self-end"
      disabled={check.isPending}
      onClick={() => {
        check.mutate();
      }}
    >
      {t('admin.domains.setup.verify')}
    </Button>
  );
}

/** A DNS record row: what to add, and what the last check found. */
interface DnsRecordRow {
  readonly type: string;
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly state: string;
}

/**
 * The table of DNS records to add (46): type, name as panels ask for it, value, what the last
 * check found, and a copy button. Shared by a connecting domain's card and the sender email
 * card, which name their first columns and states as their designs do.
 *
 * @param props - The table's name, its records, and the words for its columns and states.
 * @param props.label - The table's accessible name.
 * @param props.records - The records.
 * @param props.headings - The type and name columns' headings.
 * @param props.stateLabels - The found and missing states' words.
 * @returns The table.
 */
function DnsRecordsTable({
  label,
  records,
  headings,
  stateLabels,
}: {
  readonly label: string;
  readonly records: readonly DnsRecordRow[];
  readonly headings: { readonly type: string; readonly name: string };
  readonly stateLabels: { readonly found: string; readonly missing: string };
}): React.JSX.Element {
  const { t } = useI18n<DomainsCatalog>();
  const { showToast } = useToast();
  const copyValue = (value: string) => {
    void navigator.clipboard.writeText(value).then(() => {
      showToast({ variant: 'success', title: t('admin.domains.setup.copied') });
    });
  };
  return (
    <Table label={label}>
      <TableHeader>
        <TableRow>
          <TableHead>{headings.type}</TableHead>
          <TableHead>{headings.name}</TableHead>
          <TableHead>{t('admin.domains.setup.column.value')}</TableHead>
          <TableHead>{t('admin.domains.setup.column.status')}</TableHead>
          <TableHead className="w-12">
            <span className="sr-only">{t('admin.domains.setup.column.value')}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {records.map((record) => (
          <TableRow key={`${record.type} ${record.name} ${record.value}`}>
            <TableCell>
              <Badge variant="secondary">{record.type}</Badge>
            </TableCell>
            <TableCell dir="ltr" className="text-start">
              {record.label}
            </TableCell>
            <TableCell dir="ltr" className="max-w-64 break-all text-start">
              {record.value}
            </TableCell>
            <TableCell>
              {record.state === 'found' ? (
                <Badge variant="success" icon="check">
                  {stateLabels.found}
                </Badge>
              ) : (
                <Badge variant={record.state === 'missing' ? 'warning' : 'outline'} icon="clock">
                  {record.state === 'missing'
                    ? stateLabels.missing
                    : t('admin.domains.setup.state.unchecked')}
                </Badge>
              )}
            </TableCell>
            <TableCell>
              <IconButton
                icon="copy"
                variant="ghost"
                label={t('admin.domains.setup.copy', { name: record.type })}
                onClick={() => {
                  copyValue(record.value);
                }}
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * The sender email card (46, P4-02c): so order emails from the store's domain do not land in
 * spam. Its SPF, DKIM and DMARC records with what the last check found, how many are still
 * missing, and "Verify now" for those who may change settings.
 *
 * @param props - The store, its sender domain and whether the person may check it.
 * @param props.storeId - The store.
 * @param props.sender - The sender domain.
 * @param props.canEdit - Whether the person may ask for a check.
 * @returns The card.
 */
function SenderEmailCard({
  storeId,
  sender,
  canEdit,
}: {
  readonly storeId: string;
  readonly sender: SenderDomainRecord;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t } = useI18n<DomainsCatalog>();
  const missing = sender.records.filter((record) => record.state !== 'found').length;
  const verify = useRecordsCheck(
    storeId,
    () => requestSenderDomainCheck(storeId),
    (checked) =>
      checked.status === 'verified'
        ? { done: true, title: t('admin.domains.sender.verified') }
        : { done: false, title: t('admin.domains.setup.stillWaiting') },
  );
  return (
    <Card id="sender-email">
      <CardHeader
        title={t('admin.domains.sender.title')}
        description={t('admin.domains.sender.description', { address: sender.address })}
      >
        {sender.status === 'verified' ? (
          <Badge variant="success" icon="check" className="self-start">
            {t('admin.domains.sender.state.found')}
          </Badge>
        ) : (
          <Badge variant="warning" className="self-start">
            {t('admin.domains.sender.missingCount', { count: missing })}
          </Badge>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <DnsRecordsTable
          label={t('admin.domains.sender.title')}
          records={sender.records}
          headings={{
            type: t('admin.domains.sender.column.record'),
            name: t('admin.domains.sender.column.host'),
          }}
          stateLabels={{
            found: t('admin.domains.sender.state.found'),
            missing: t('admin.domains.sender.state.missing'),
          }}
        />
        {canEdit && sender.status !== 'verified' && <VerifyNowButton check={verify} />}
      </CardContent>
    </Card>
  );
}

/**
 * The dialog that connects a domain: the domain typed, then the platform's answer (refused
 * with the reason, or added with its records below the table).
 *
 * @param props - The store, whether it is open, and what to do after.
 * @param props.storeId - The store.
 * @param props.open - Whether it is open.
 * @param props.onOpenChange - Opens or closes it.
 * @param props.onConnected - Refreshes the list.
 * @returns The dialog.
 */
function ConnectDomainDialog({
  storeId,
  open,
  onOpenChange,
  onConnected,
}: {
  readonly storeId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConnected: () => Promise<void>;
}): React.JSX.Element {
  const { t } = useI18n<DomainsCatalog>();
  const [hostname, setHostname] = useState('');
  const [refusal, setRefusal] = useState<ReturnType<typeof readConnectError> | null>(null);
  const connect = useMutation({
    mutationFn: () => submitStoreDomain(storeId, hostname),
    onSuccess: async () => {
      setHostname('');
      onOpenChange(false);
      await onConnected();
    },
    onError: (error) => {
      setRefusal(readConnectError(error));
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setRefusal(null);
        onOpenChange(next);
      }}
    >
      <DialogContent
        title={t('admin.domains.dialog.title')}
        description={t('admin.domains.dialog.description')}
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
            <Button
              type="submit"
              form="connect-domain"
              disabled={connect.isPending || hostname.trim() === ''}
            >
              {t('admin.domains.dialog.submit')}
            </Button>
          </>
        }
      >
        <form
          id="connect-domain"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setRefusal(null);
            connect.mutate();
          }}
        >
          <FormField
            label={t('admin.domains.dialog.hostname')}
            helper={t('admin.domains.dialog.hostnameHelp')}
            error={refusal ? t(`admin.domains.error.${refusal}`) : undefined}
          >
            <Input
              value={hostname}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              maxLength={253}
              onChange={(event) => {
                setHostname(event.target.value);
              }}
            />
          </FormField>
        </form>
      </DialogContent>
    </Dialog>
  );
}
