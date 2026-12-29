/**
 * Password health: leaked, weak, reused and old logins across the caller's vaults.
 *
 * The API opens the logins in memory to compare them and returns verdicts only,
 * so nothing on this page is a secret. A flagged row opens its item right here
 * (`?item=`), so closing it, or saving a new password, leaves the person on the
 * report to work through the next one.
 */

import { useCallback, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { SearchX, ShieldCheck } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import type {
  WeldPassHealthEntry,
  WeldPassPasswordIssue,
  WeldPassVault,
} from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { OutsideEuNotice } from '@/components/outside-eu/outside-eu-notice';
import { PassListSkeleton } from '@/app/weldpass/skeletons';
import {
  PanelEntityList,
  type ColumnDef,
  type GroupConfig,
} from '@/components/panel-entity-list';
import {
  useWeldPassHealth,
  useWeldPassItems,
  useWeldPassVaults,
} from '@/hooks/queries/use-weldpass-passwords-queries';
import { formatDateTime } from '@/lib/utils';
import { sortVaults } from '@weldsuite/app-api-client/schemas/weldpass-items';
import { errorMessage } from '../../components/shared';
import { emptyIcon, usePassBreadcrumbs } from '../../components/page-kit';
import { OpenItemDialogs } from '../components/open-item-dialogs';
import { PasswordsGate } from '../components/passwords-gate';
import { usePasswordsT } from '../lib/use-passwords-t';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';

const ISSUE_VARIANT: Record<WeldPassPasswordIssue, 'destructive' | 'warning' | 'secondary'> = {
  leaked: 'destructive',
  weak: 'destructive',
  reused: 'warning',
  old: 'secondary',
};

/** Worst first. A login with several issues is listed under its worst one. */
const ISSUE_ORDER: WeldPassPasswordIssue[] = ['leaked', 'weak', 'reused', 'old'];

function worstIssue(entry: WeldPassHealthEntry): WeldPassPasswordIssue | undefined {
  return ISSUE_ORDER.find((issue) => entry.issues.includes(issue));
}

export default function WeldPassPasswordHealthPage() {
  return (
    <PasswordsGate pageLabel="WeldPass password health">
      <HealthReport />
    </PasswordsGate>
  );
}

function HealthReport() {
  const tp = usePasswordsT();
  usePassBreadcrumbs({ label: tp('health.title') });

  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { item?: string };
  const { data: report, isLoading, error, refetch } = useWeldPassHealth();
  const { data: vaultList } = useWeldPassVaults();
  // The opened item is looked up among all items, not only the flagged ones,
  // so it stays open when a restore from its history makes it healthy.
  const itemsQuery = useWeldPassItems();

  const vaults = useMemo(() => sortVaults(vaultList ?? []), [vaultList]);
  const vaultsById = useMemo(
    () => new Map<string, WeldPassVault>(vaults.map((vault) => [vault.id, vault])),
    [vaults],
  );

  // A personal vault is shown by a translated label, never its stored name.
  const personalLabel = tp('vaults.personal');
  const vaultLabel = useCallback(
    (vault: WeldPassVault) => (vault.kind === 'personal' ? personalLabel : vault.name),
    [personalLabel],
  );

  function vaultName(vaultId: string) {
    const vault = vaultsById.get(vaultId);
    return vault ? vaultLabel(vault) : '';
  }

  const openItem = search.item
    ? itemsQuery.data?.find((item) => item.id === search.item)
    : undefined;

  // Opening an item adds a history entry, so Back closes it; closing replaces.
  const setOpenItem = useCallback(
    (itemId: string | undefined) =>
      void navigate({
        to: '/weldpass/health',
        search: itemId ? { item: itemId } : {},
        replace: !itemId,
      }),
    [navigate],
  );

  // A link to an item that no longer exists (moved away, deleted, no access)
  // should not leave a dead `?item=` behind.
  useEffect(() => {
    if (search.item && itemsQuery.isSuccess && !openItem) setOpenItem(undefined);
  }, [search.item, itemsQuery.isSuccess, openItem, setOpenItem]);

  const columns: ColumnDef<WeldPassHealthEntry>[] = [
    {
      id: 'title',
      header: tp('table.name'),
      width: 'flex-1 min-w-[160px]',
      render: (entry) => <span className="block truncate font-medium" title={entry.title}>{entry.title}</span>,
    },
    {
      id: 'issues',
      header: tp('health.issuesColumn'),
      // Under the name while the list is too narrow for both.
      width:
        'order-last basis-full @[560px]/list:order-none @[560px]/list:w-[240px] @[560px]/list:shrink-0 @[560px]/list:basis-auto',
      headerClassName: 'hidden @[560px]/list:block',
      render: (entry) => (
        <span className="flex flex-wrap items-center gap-1.5">
          {entry.issues.map((issue) => (
            <Badge key={issue} variant={ISSUE_VARIANT[issue]}>
              {issue === 'reused'
                ? tp('health.issues.reused', { count: entry.reuseCount })
                : tp(`health.issues.${issue}`)}
            </Badge>
          ))}
        </span>
      ),
    },
    {
      id: 'site',
      header: tp('table.site'),
      width: 'hidden shrink-0 @[780px]/list:block @[780px]/list:w-[200px]',
      render: (entry) => (
        <span className="block truncate text-muted-foreground">{entry.host ?? '—'}</span>
      ),
    },
    {
      id: 'vault',
      header: tp('table.vault'),
      width: 'hidden shrink-0 @[1180px]/list:block @[1180px]/list:w-[160px]',
      render: (entry) => (
        <span className="block truncate text-muted-foreground">
          {vaultName(entry.vaultId) || '—'}
        </span>
      ),
    },
    {
      id: 'changed',
      header: tp('health.changed'),
      width: 'hidden shrink-0 @[1000px]/list:block @[1000px]/list:w-[200px]',
      render: (entry) => (
        <span className={`whitespace-nowrap text-sm tabular-nums${entry.passwordChangedAt ? '' : ' text-muted-foreground'}`}>
          {entry.passwordChangedAt ? formatDateTime(entry.passwordChangedAt) : '—'}
        </span>
      ),
    },
  ];

  // One section per issue, each with its count, in place of summary cards.
  const groups: GroupConfig<WeldPassHealthEntry>[] = ISSUE_ORDER.map((issue, index) => ({
    id: issue,
    label: tp(`health.${issue}`),
    filter: (entry) => worstIssue(entry) === issue,
    sortOrder: index,
  }));

  if (isLoading) return <PassListSkeleton />;

  // Nothing checked yet reads differently from everything checked and fine.
  const emptyState =
    report && report.checked > 0
      ? {
          icon: emptyIcon(ShieldCheck),
          title: tp('health.healthyTitle'),
          description: tp('health.allHealthy'),
        }
      : {
          icon: emptyIcon(ShieldCheck),
          title: tp('health.emptyTitle'),
          description: tp('health.emptyDescription'),
        };

  if (error || !report) {
    return (
      <div className="space-y-3 p-6">
        <ErrorBanner error={errorMessage(error, tp('health.loadFailed'))} />
        <Button variant="outline" size="sm" onClick={() => void refetch()}>
          {tp('retry')}
        </Button>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-3 px-4 pt-4 empty:hidden">
        {report.leakCheck && <OutsideEuNotice services={['haveibeenpwned']} />}
        {report.leakCheck === 'incomplete' && (
          <InfoBanner variant="warning">{tp('health.leakCheckIncomplete')}</InfoBanner>
        )}
      </div>
      <PanelEntityList<WeldPassHealthEntry>
        items={report.items}
        isLoading={false}
        columns={columns}
        rowClassName="flex-wrap gap-y-1.5 @[560px]/list:flex-nowrap"
        groups={groups}
        onRowClick={(entry) => setOpenItem(entry.id)}
        searchFields={['title']}
        searchPlaceholder={tp('toolbar.search')}
        leftActionButtons={
          report.items.length > 0 ? (
            <span className="text-sm font-medium">{tp('health.attentionTitle')}</span>
          ) : undefined
        }
        actionButtons={
          <Button asChild variant="outline" size="sm" className="h-8">
            <Link to="/weldpass">{tp('health.goToPasswords')}</Link>
          </Button>
        }
        emptyState={emptyState}
        noResultsState={{
          icon: emptyIcon(SearchX),
          title: tp('empty.noResultsTitle'),
          description: tp('empty.noResultsDescription'),
        }}
      />

      <OpenItemDialogs
        item={openItem}
        vaults={vaults}
        vaultLabel={vaultLabel}
        onClose={() => setOpenItem(undefined)}
      />
    </>
  );
}
