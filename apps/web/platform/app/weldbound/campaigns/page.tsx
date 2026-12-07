/**
 * WeldBound campaigns: an infinite list with a status filter and a search box
 * (both answered by the server). A draft opens the wizard, a scheduled
 * campaign opens it too (to unschedule), everything else opens its report.
 */

import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Copy, Mail, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { useCan } from '@weldsuite/permissions/react';
import { BOUND_CAMPAIGN_STATUSES, type BoundCampaign, type BoundCampaignStatus } from '@weldsuite/app-api-client/schemas/bound';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { DropdownMenuItem, DropdownMenuSeparator } from '@weldsuite/ui/components/dropdown-menu';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { PanelEntityList, type ColumnDef } from '@/components/panel-entity-list';
import { EmptyStateIllustration } from '@/components/entity-list';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { useBoundCampaigns, useDeleteBoundCampaign, useDuplicateBoundCampaign } from '@/hooks/queries/use-bound-queries';
import { useReachFormat } from '@/lib/reach/format';
import { useRouter } from '@/lib/router';
import { CampaignStatusBadge, canDeleteCampaign } from './status-badge';

const SEARCH_DEBOUNCE_MS = 300;

function rate(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0;
}

export default function WeldBoundCampaignsPage() {
  const t = useTranslations();
  const router = useRouter();
  const format = useReachFormat();
  const canCreate = useCan('bound_campaigns:create');
  const canDelete = useCan('bound_campaigns:delete');
  useBreadcrumbs([{ label: t('weldbound.title'), href: '/weldbound' }, { label: t('weldbound.nav.campaigns') }]);

  const [status, setStatus] = useState<BoundCampaignStatus | undefined>();
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<BoundCampaign | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText]);

  const query = useBoundCampaigns({ status, search: search || undefined });
  const campaigns = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data]);
  const duplicate = useDuplicateBoundCampaign();
  const remove = useDeleteBoundCampaign();
  useCreateIntent(() => router.push('/weldbound/campaigns/new'), { ready: canCreate });

  const open = (campaign: BoundCampaign) =>
    router.push(campaign.status === 'draft' || campaign.status === 'scheduled' ? `/weldbound/campaigns/${campaign.id}` : `/weldbound/campaigns/${campaign.id}/report`);

  const confirmDuplicate = async (campaign: BoundCampaign) => {
    try {
      const res = await duplicate.mutateAsync(campaign.id);
      toast.success(t('weldbound.campaigns.duplicated'));
      router.push(`/weldbound/campaigns/${res.data.id}`);
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('weldbound.campaigns.duplicateFailed'));
    }
  };

  const confirmDelete = async (campaign: BoundCampaign) => {
    try {
      await remove.mutateAsync(campaign.id);
      toast.success(t('weldbound.campaigns.deleted', { name: campaign.name }));
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('weldbound.campaigns.deleteFailed'));
    } finally {
      setDeleting(null);
    }
  };

  const whenText = (campaign: BoundCampaign): string => {
    if (campaign.status === 'scheduled' && campaign.scheduledAt) return t('weldbound.campaigns.when.scheduled', { when: format.dateTime(campaign.scheduledAt) });
    if (campaign.status === 'sent' && (campaign.finishedAt ?? campaign.startedAt)) return t('weldbound.campaigns.when.sent', { when: format.dateTime((campaign.finishedAt ?? campaign.startedAt) as string) });
    if (campaign.status === 'sending' && campaign.startedAt) return t('weldbound.campaigns.when.started', { when: format.dateTime(campaign.startedAt) });
    return t('weldbound.campaigns.when.updated', { when: format.relative(campaign.updatedAt) });
  };

  const number = (value: number) => <span className="tabular-nums">{format.number(value)}</span>;
  const withRate = (value: number, whole: number) => (
    <div className="text-right tabular-nums">
      {format.number(value)}
      <span className="ml-1 text-xs text-muted-foreground">{format.percent(rate(value, whole))}</span>
    </div>
  );

  const columns: ColumnDef<BoundCampaign>[] = [
    {
      id: 'name',
      header: t('weldbound.campaigns.columns.name'),
      width: 'flex-1',
      render: (campaign) => (
        <div className="min-w-0">
          <span className="block truncate font-medium">{campaign.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{campaign.subject || t('weldbound.campaigns.noSubject')}</span>
        </div>
      ),
    },
    {
      id: 'status',
      header: t('weldbound.campaigns.columns.status'),
      width: 'w-[110px]',
      render: (campaign) => <CampaignStatusBadge status={campaign.status} />,
    },
    {
      id: 'when',
      header: t('weldbound.campaigns.columns.when'),
      width: 'hidden md:block md:w-[200px]',
      render: (campaign) => <span className="text-sm">{whenText(campaign)}</span>,
    },
    {
      id: 'recipients',
      header: t('weldbound.campaigns.columns.recipients'),
      width: 'hidden md:block md:w-[90px]',
      headerClassName: 'md:text-right',
      render: (campaign) => <div className="text-right">{number(campaign.recipientsTotal)}</div>,
    },
    {
      id: 'delivered',
      header: t('weldbound.campaigns.columns.delivered'),
      width: 'hidden lg:block lg:w-[110px]',
      headerClassName: 'lg:text-right',
      render: (campaign) => withRate(campaign.deliveredCount, campaign.recipientsTotal),
    },
    {
      id: 'opened',
      header: t('weldbound.campaigns.columns.opened'),
      width: 'hidden lg:block lg:w-[110px]',
      headerClassName: 'lg:text-right',
      render: (campaign) => withRate(campaign.openedCount, campaign.deliveredCount),
    },
    {
      id: 'clicked',
      header: t('weldbound.campaigns.columns.clicked'),
      width: 'hidden xl:block xl:w-[110px]',
      headerClassName: 'xl:text-right',
      render: (campaign) => withRate(campaign.clickedCount, campaign.deliveredCount),
    },
  ];

  const statusOptions = BOUND_CAMPAIGN_STATUSES.map((value) => ({ value, label: t(`weldbound.campaigns.status.${value}`) }));
  const isFiltered = status !== undefined || search !== '';

  return (
    <>
      <PanelEntityList<BoundCampaign>
        items={campaigns}
        isLoading={query.isLoading}
        error={query.error}
        columns={columns}
        onRowClick={open}
        rowMenu={(campaign) => (
          <>
            <DropdownMenuItem onSelect={() => open(campaign)}>
              <Pencil aria-hidden />
              {t('weldbound.campaigns.open')}
            </DropdownMenuItem>
            {campaign.status !== 'draft' && (
              <DropdownMenuItem onSelect={() => router.push(`/weldbound/campaigns/${campaign.id}/report`)}>
                <BarChart3 aria-hidden />
                {t('weldbound.campaigns.viewReport')}
              </DropdownMenuItem>
            )}
            {canCreate && (
              <DropdownMenuItem onSelect={() => void confirmDuplicate(campaign)}>
                <Copy aria-hidden />
                {t('weldbound.campaigns.duplicate')}
              </DropdownMenuItem>
            )}
            {canDelete && canDeleteCampaign(campaign.status) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(campaign)}>
                  <Trash2 aria-hidden />
                  {t('common.actions.delete')}
                </DropdownMenuItem>
              </>
            )}
          </>
        )}
        searchQuery={searchText}
        onSearchChange={setSearchText}
        searchPlaceholder={t('weldbound.campaigns.searchPlaceholder')}
        searchFields={['name']}
        hideFilter
        actionButtons={
          <FilterSelect
            value={status}
            onChange={(value) => setStatus(value as BoundCampaignStatus | undefined)}
            options={statusOptions}
            allLabel={t('weldbound.campaigns.allStatuses')}
            ariaLabel={t('weldbound.campaigns.statusFilter')}
          />
        }
        createButton={canCreate ? { label: t('weldbound.campaigns.new'), onClick: () => router.push('/weldbound/campaigns/new') } : undefined}
        hasMore={query.hasNextPage}
        isLoadingMore={query.isFetchingNextPage}
        onLoadMore={() => void query.fetchNextPage()}
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <Mail className="h-10 w-10 text-muted-foreground/60" strokeWidth={1.5} />
            </EmptyStateIllustration>
          ),
          title: isFiltered ? t('weldbound.campaigns.noResultsTitle') : t('weldbound.campaigns.emptyTitle'),
          description: isFiltered ? t('weldbound.campaigns.noResultsDescription') : t('weldbound.campaigns.emptyDescription'),
          action: canCreate && !isFiltered ? { label: t('weldbound.campaigns.emptyAction'), onClick: () => router.push('/weldbound/campaigns/new') } : undefined,
        }}
        noResultsState={{ title: t('weldbound.campaigns.noResultsTitle'), description: t('weldbound.campaigns.noResultsDescription') }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => !next && setDeleting(null)}
        variant="destructive"
        title={t('weldbound.campaigns.deleteTitle')}
        description={t('weldbound.campaigns.deleteDescription', { name: deleting?.name ?? '' })}
        confirmLabel={t('common.actions.delete')}
        onConfirm={() => (deleting ? confirmDelete(deleting) : undefined)}
      />
    </>
  );
}
