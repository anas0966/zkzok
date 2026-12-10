/**
 * All stores of the account (Figma 07): subscriptions and team at a glance, search and
 * filters, a grid or list of stores with their status, plan and team, archiving (owners),
 * a new store, and recent activity. Sales and orders arrive with the orders module.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import {
  STORE_PLANS,
  STORE_STATUSES,
  calculateNextRenewal,
  type MarketCountry,
} from '@zkzok/core/stores/catalog';
import { formatDate } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Icon,
  IconButton,
  Input,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
  readInitials,
} from '@zkzok/ui';
import { Suspense, lazy, useState } from 'react';
import { chooseCurrentStore } from './current-account.ts';
import { GraphqlRequestError } from './graphql-client.ts';
import {
  StoreStatusBadge,
  ViewToggle,
  calculateStoreMonthlyUsd,
  UsdAmount,
  useAccountStores,
} from './hub-parts.tsx';
import { FilterSelect } from './filter-select.tsx';
import type { AdminCatalog } from './messages.ts';
import { STORES_QUERY_KEY } from './session.ts';
import { archiveAccountStore, restoreAccountStore, type SetupStore } from './setup-api.ts';
import { fetchTeamInvitations, fetchTeamMembers, type TeamMember } from './team-api.ts';

/** Team avatars shown on a store card at most. */
const CARD_AVATARS = 4;

// Secondary: the card (and the activity page it lives in) loads after the stores have
// rendered, so it never delays the first paint of the hub (P1-11).
const RecentActivityCard = lazy(async () => ({
  default: (await import('./activity-page.tsx')).RecentActivityCard,
}));

/**
 * Lists the people who can reach a store: its owners and the members with a role there.
 *
 * @param members - The account's team.
 * @param storeId - The store.
 * @returns Those people.
 */
function listStoreTeam(members: readonly TeamMember[], storeId: string): TeamMember[] {
  return members.filter(
    (member) => member.isOwner || member.stores.some((store) => store.storeId === storeId),
  );
}

/**
 * Screen 07: the account's stores.
 *
 * @returns The page.
 */
export function StoresPage(): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  const { account, stores, isPending } = useAccountStores();
  const accountId = account?.id ?? '';
  const settings = account?.permissions.find((row) => row.area === 'settings');
  const canSeeTeam = hasAccess(settings, 'view');
  const members = useQuery({
    queryKey: ['team', accountId, 'members'],
    queryFn: () => fetchTeamMembers(accountId),
    enabled: account !== undefined && canSeeTeam,
  });
  const invitations = useQuery({
    queryKey: ['team', accountId, 'invitations'],
    queryFn: () => fetchTeamInvitations(accountId),
    enabled: account !== undefined && canSeeTeam,
  });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [plan, setPlan] = useState('all');
  const [country, setCountry] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [archiving, setArchiving] = useState<SetupStore | null>(null);

  if (isPending) return <p className="text-muted-foreground">{t('common.loading')}</p>;
  const archivedCount = stores.filter((store) => store.status === 'archived').length;
  const needle = search.trim().toLocaleLowerCase(locale);
  const shown = stores.filter(
    (store) =>
      (showArchived || store.status !== 'archived') &&
      (!needle ||
        store.name.toLocaleLowerCase(locale).includes(needle) ||
        store.address.toLocaleLowerCase(locale).includes(needle)) &&
      (status === 'all' || store.status === status) &&
      (plan === 'all' || store.plan === plan) &&
      (country === 'all' || store.country === country),
  );
  const live = stores.filter((store) => store.status !== 'archived');
  const monthlyTotal = live.reduce((sum, store) => sum + calculateStoreMonthlyUsd(store), 0);
  const nextCharge = live
    .map((store) => calculateNextRenewal(store.trialEndsAt, store.billingInterval))
    .filter((date): date is Date => date !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const countries = [...new Set(stores.map((store) => store.country))];
  const team = members.data ?? [];
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('admin.stores.title')}</h1>
          <p className="text-body-default text-muted-foreground">
            {t('admin.stores.subtitle', { count: live.length })}
          </p>
        </div>
        {account?.isOwner && (
          <Button icon="plus" asChild>
            <Link to="/setup">{t('admin.stores.newStore')}</Link>
          </Button>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardContent className="flex flex-col gap-1 pt-6">
            <span className="flex items-center justify-between text-body-small text-muted-foreground">
              {t('admin.stores.kpi.subscriptions')}
              <Icon name="receipt" size={16} />
            </span>
            <span className="text-heading-h3">
              <UsdAmount amount={monthlyTotal} />
              <span className="text-body-default text-muted-foreground">
                {' '}
                {t('admin.stores.kpi.perMonth')}
              </span>
            </span>
            <span className="text-body-small text-muted-foreground">
              {nextCharge
                ? t('admin.stores.kpi.nextCharge', {
                    date: formatDate(locale, nextCharge, { day: 'numeric', month: 'short' }),
                  })
                : t('admin.stores.kpi.noCharge')}
            </span>
          </CardContent>
        </Card>
        {canSeeTeam && (
          <Card>
            <CardContent className="flex flex-col gap-1 pt-6">
              <span className="flex items-center justify-between text-body-small text-muted-foreground">
                {t('admin.stores.kpi.team')}
                <Icon name="users" size={16} />
              </span>
              <span className="text-heading-h3">{team.length}</span>
              <span className="text-body-small text-muted-foreground">
                {t('admin.stores.kpi.pendingInvites', { count: invitations.data?.length ?? 0 })}
              </span>
            </CardContent>
          </Card>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          className="w-64"
          placeholder={t('admin.stores.search')}
          aria-label={t('admin.stores.search')}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
        <FilterSelect
          label={t('admin.stores.filter.status')}
          value={status}
          onChange={setStatus}
          options={[
            ['all', t('admin.stores.filter.allStatuses')],
            ...STORE_STATUSES.map((value): [string, string] => [
              value,
              t(`admin.stores.status.${value}`),
            ]),
          ]}
        />
        <FilterSelect
          label={t('admin.stores.filter.plan')}
          value={plan}
          onChange={setPlan}
          options={[
            ['all', t('admin.stores.filter.allPlans')],
            ...STORE_PLANS.map((option): [string, string] => [
              option.id,
              t(`admin.setup.plan.name.${option.id}`),
            ]),
          ]}
        />
        <FilterSelect
          label={t('admin.stores.filter.country')}
          value={country}
          onChange={setCountry}
          options={[
            ['all', t('admin.stores.filter.allCountries')],
            ...countries.map((code): [string, string] => [code, formatCountry(locale, code)]),
          ]}
        />
        <span className="flex-1" />
        <Switch
          label={t('admin.stores.showArchived', { count: archivedCount })}
          checked={showArchived}
          onCheckedChange={setShowArchived}
        />
        <ViewToggle
          label={t('admin.stores.view')}
          value={view}
          onChange={setView}
          options={[
            ['grid', t('admin.stores.view.grid')],
            ['list', t('admin.stores.view.list')],
          ]}
        />
      </div>
      {shown.length === 0 && !account?.isOwner ? (
        <EmptyState
          icon="store"
          title={t('admin.stores.empty.title')}
          description={t('admin.stores.empty.body')}
        />
      ) : view === 'grid' ? (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {shown.map((store) => (
            <li key={store.id}>
              <StoreCard
                store={store}
                team={listStoreTeam(team, store.id)}
                isOwner={account?.isOwner ?? false}
                onArchive={setArchiving}
              />
            </li>
          ))}
          {account?.isOwner && (
            <li>
              <Link
                to="/setup"
                className="flex h-full min-h-48 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border p-6 text-center hover:bg-accent"
              >
                <Icon name="plus" size={20} />
                <span className="text-label-default">{t('admin.stores.create.title')}</span>
                <span className="text-body-small text-muted-foreground">
                  {t('admin.stores.create.body')}
                </span>
              </Link>
            </li>
          )}
        </ul>
      ) : (
        <StoreTable
          stores={shown}
          team={team}
          isOwner={account?.isOwner ?? false}
          onArchive={setArchiving}
        />
      )}
      <Suspense fallback={null}>
        <RecentActivityCard />
      </Suspense>
      <Dialog
        open={archiving !== null}
        onOpenChange={(open) => {
          if (!open) setArchiving(null);
        }}
      >
        {archiving && (
          <ArchiveStoreDialog
            store={archiving}
            onDone={() => {
              setArchiving(null);
            }}
          />
        )}
      </Dialog>
    </section>
  );
}

/**
 * Names a country in the admin's language.
 *
 * @param locale - The admin's language.
 * @param code - The country code.
 * @returns Its name, or the code.
 */
function formatCountry(locale: string, code: MarketCountry): string {
  return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
}

/** Props of a store's card or row. */
interface StoreEntryProps {
  readonly store: SetupStore;
  readonly isOwner: boolean;
  readonly onArchive: (store: SetupStore) => void;
}

/**
 * Opens a store: an unfinished one resumes its setup, a finished one becomes the current
 * store of the admin.
 *
 * @param props - The store.
 * @returns The button.
 */
function OpenStoreButton({ store }: { readonly store: SetupStore }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  if (store.status === 'setup') {
    return (
      <Button variant="outline" asChild>
        <Link to="/setup">{t('admin.stores.continueSetup')}</Link>
      </Button>
    );
  }
  return (
    <Button
      variant="outline"
      icon="right"
      disabled={store.status === 'archived'}
      onClick={() => {
        chooseCurrentStore(store.id);
        void navigate({ to: '/s/$storeId', params: { storeId: store.id } });
      }}
    >
      {t('admin.stores.openAdmin')}
    </Button>
  );
}

/**
 * The "…" menu of a store: archive or restore, for owners.
 *
 * @param props - The store, whether the viewer owns the account, and the archive opener.
 * @returns The menu, or nothing for non-owners.
 */
function StoreMenu({ store, isOwner, onArchive }: StoreEntryProps): React.JSX.Element | null {
  const { t } = useI18n<AdminCatalog>();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const restore = useMutation({
    mutationFn: () => restoreAccountStore(store.id),
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.stores.restored', { name: store.name }) });
      await queryClient.invalidateQueries({ queryKey: STORES_QUERY_KEY });
    },
  });
  if (!isOwner) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          icon="more"
          variant="ghost"
          size="sm"
          label={t('admin.stores.actions', { name: store.name })}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {store.status === 'archived' ? (
          <DropdownMenuItem
            icon="undo"
            onSelect={() => {
              restore.mutate();
            }}
          >
            {t('admin.stores.restore')}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            icon="box"
            destructive
            onSelect={() => {
              onArchive(store);
            }}
          >
            {t('admin.stores.archive')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Up to four team avatars.
 *
 * @param props - The people.
 * @returns The avatars.
 */
function TeamAvatars({ team }: { readonly team: readonly TeamMember[] }): React.JSX.Element {
  return (
    <span className="flex -space-x-2 rtl:space-x-reverse">
      {team.slice(0, CARD_AVATARS).map((member) => (
        <Avatar
          key={member.userId}
          initials={readInitials(member.name)}
          size="sm"
          alt={member.name}
        />
      ))}
    </span>
  );
}

/**
 * A store in the grid of screen 07.
 *
 * @param props - The store, its team, owner rights and the archive opener.
 * @returns The card.
 */
function StoreCard({
  store,
  team,
  isOwner,
  onArchive,
}: StoreEntryProps & { readonly team: readonly TeamMember[] }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <Card className="h-full overflow-hidden">
      <div className="flex items-start justify-between bg-muted p-4">
        <span className="flex size-10 items-center justify-center rounded-md bg-foreground text-label-default text-background">
          {readInitials(store.name)}
        </span>
        <span className="flex items-center gap-1">
          <StoreStatusBadge store={store} />
          <StoreMenu store={store} isOwner={isOwner} onArchive={onArchive} />
        </span>
      </div>
      <CardContent className="flex flex-col gap-3 pt-4">
        <div className="flex flex-col">
          <span className="flex items-center gap-2">
            <h2 className="text-heading-h5">{store.name}</h2>
            <Badge variant="outline">
              {store.plan ? t(`admin.setup.plan.name.${store.plan}`) : t('admin.stores.noPlan')}
            </Badge>
          </span>
          <span className="text-body-small text-muted-foreground" dir="ltr">
            {store.address}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <TeamAvatars team={team} />
          <OpenStoreButton store={store} />
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * The list view of screen 07.
 *
 * @param props - The stores, the team, owner rights and the archive opener.
 * @returns The table.
 */
function StoreTable({
  stores,
  team,
  isOwner,
  onArchive,
}: {
  readonly stores: readonly SetupStore[];
  readonly team: readonly TeamMember[];
  readonly isOwner: boolean;
  readonly onArchive: (store: SetupStore) => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  return (
    <Table label={t('admin.stores.title')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('admin.stores.column.store')}</TableHead>
          <TableHead>{t('admin.stores.column.plan')}</TableHead>
          <TableHead>{t('admin.stores.column.status')}</TableHead>
          <TableHead>{t('admin.stores.column.country')}</TableHead>
          <TableHead>{t('admin.stores.column.team')}</TableHead>
          <TableHead>
            <span className="sr-only">{t('admin.stores.actions', { name: '' })}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {stores.map((store) => (
          <TableRow key={store.id}>
            <TableCell>
              <div className="flex flex-col">
                <span>{store.name}</span>
                <span className="text-body-small text-muted-foreground" dir="ltr">
                  {store.address}
                </span>
              </div>
            </TableCell>
            <TableCell>
              {store.plan ? t(`admin.setup.plan.name.${store.plan}`) : t('admin.stores.noPlan')}
            </TableCell>
            <TableCell>
              <StoreStatusBadge store={store} />
            </TableCell>
            <TableCell>{formatCountry(locale, store.country)}</TableCell>
            <TableCell>
              <TeamAvatars team={listStoreTeam(team, store.id)} />
            </TableCell>
            <TableCell>
              <span className="flex items-center justify-end gap-2">
                <OpenStoreButton store={store} />
                <StoreMenu store={store} isOwner={isOwner} onArchive={onArchive} />
              </span>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * Confirms archiving a store.
 *
 * @param props - The store and what to do when done.
 * @returns The dialog's content.
 */
function ArchiveStoreDialog({
  store,
  onDone,
}: {
  readonly store: SetupStore;
  readonly onDone: () => void;
}): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const archive = useMutation({
    mutationFn: () => archiveAccountStore(store.id),
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.stores.archived', { name: store.name }) });
      await queryClient.invalidateQueries({ queryKey: STORES_QUERY_KEY });
      onDone();
    },
  });
  const forbidden =
    archive.error instanceof GraphqlRequestError && archive.error.code === 'FORBIDDEN';
  return (
    <DialogContent
      title={t('admin.stores.archiveTitle', { name: store.name })}
      description={t('admin.stores.archiveDescription')}
      closeLabel={t('common.close')}
      footer={
        <>
          <Button variant="outline" onClick={onDone}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={archive.isPending}
            onClick={() => {
              archive.mutate();
            }}
          >
            {t('admin.stores.archive')}
          </Button>
        </>
      }
    >
      {archive.error && (
        <Alert
          variant="destructive"
          role="alert"
          title={t(forbidden ? 'admin.stores.error.forbidden' : 'admin.stores.error.unknown')}
        />
      )}
    </DialogContent>
  );
}
