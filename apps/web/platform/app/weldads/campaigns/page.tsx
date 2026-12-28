'use client';

import { useMemo, useState } from 'react';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { Megaphone, MoreHorizontal, Pause, Play, Pencil, Plus } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { getTranslations } from '@/lib/i18n';
import { Link } from '@/lib/router';
import {
  useWeldAdsAccounts,
  useWeldAdsCampaigns,
  useUpdateWeldAdsCampaign,
  type AdCampaignRow,
} from '@/hooks/queries/use-weldads-queries';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { formatAdCount, formatAdRate, formatAdSpend } from './format-metrics';
import { AddAccountDialog } from '../accounts/add-account-dialog';
import { CampaignFormDialog } from './campaign-form-dialog';
import { AdsCampaignsSkeleton } from '../skeletons';

function campaignStatusLabel(status: string | null | undefined) {
  const statuses = getTranslations('weldads').statuses;
  if (!status) return '—';
  return statuses[status as keyof typeof statuses] ?? status;
}

export default function WeldAdsCampaignsPage() {
  const t = getTranslations('weldads').module;
  const { can } = usePermissions();
  // Draws the numbers again once the person's number format is known.
  useWorkspaceFormat();
  const canCreate = can('ad_campaigns:create');
  const canUpdate = can('ad_campaigns:update');

  const campaigns = useWeldAdsCampaigns({ limit: 50 });
  const accounts = useWeldAdsAccounts();
  const updateCampaign = useUpdateWeldAdsCampaign();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [addingAccount, setAddingAccount] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<AdCampaignRow | null>(null);

  const selectedAccounts = useMemo(
    () => (accounts.data ?? []).filter((account) => account.isSelected),
    [accounts.data],
  );
  // Say why Create campaign is off, and where to fix it, once we know.
  const needsAccount = !!accounts.data && selectedAccounts.length === 0;
  // None to select yet: add the first one right here.
  const needsFirstAccount = accounts.data?.length === 0 && can('ad_accounts:update');
  const needsAccountText = (
    <span id="weldads-needs-account">{accounts.data?.length === 0 ? t.noAccountsForCampaign : t.noSelectedAccounts}</span>
  );
  const campaignRows = campaigns.data?.data ?? [];
  // Also when the ad accounts are what failed: Create campaign is off then.
  const accountsFailed = accounts.isError && !accounts.data;
  const accountsAction = needsFirstAccount ? (
    <Button variant="outline" size="sm" onClick={() => setAddingAccount(true)}>
      <Plus className="mr-2 h-4 w-4" />
      {t.addAccount}
    </Button>
  ) : (
    <Button asChild variant="outline" size="sm">
      <Link href="/weldads/accounts">{t.goToAccounts}</Link>
    </Button>
  );

  const openCreateDialog = () => {
    setEditingCampaign(null);
    setDialogOpen(true);
  };

  const openEditDialog = (campaign: AdCampaignRow) => {
    setEditingCampaign(campaign);
    setDialogOpen(true);
  };

  useCreateIntent(openCreateDialog, { ready: canCreate && selectedAccounts.length > 0 });

  const handleStatusChange = async (campaign: AdCampaignRow, status: 'ACTIVE' | 'PAUSED') => {
    try {
      await updateCampaign.mutateAsync({ id: campaign.id, status });
      toast.success(status === 'PAUSED' ? t.pauseSuccess : t.activateSuccess);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t.saveError);
    }
  };

  const loadFailed = campaigns.isError && !campaigns.data;

  if (campaigns.isLoading) return <AdsCampaignsSkeleton />;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t.campaignsTitle}</h1>
          <p className="text-muted-foreground">{t.campaignsDescription}</p>
        </div>
        {canCreate && (
          <Button
            onClick={openCreateDialog}
            disabled={selectedAccounts.length === 0}
            aria-describedby={needsAccount ? 'weldads-needs-account' : undefined}
          >
            <Plus className="mr-2 h-4 w-4" />
            {t.createCampaign}
          </Button>
        )}
      </div>

      {canCreate && accountsFailed && <ErrorState onRetry={() => void accounts.refetch()} />}

      {canCreate && needsAccount && campaignRows.length > 0 && (
        <InfoBanner variant="neutral" action={accountsAction}>
          {needsAccountText}
        </InfoBanner>
      )}

      {loadFailed && <ErrorState onRetry={() => void campaigns.refetch()} />}
      {!loadFailed && campaignRows.length === 0 && (
        <EmptyState
          icon={Megaphone}
          title={t.noCampaigns}
          description={needsAccount ? needsAccountText : undefined}
          action={needsAccount ? accountsAction : undefined}
        />
      )}
      {campaignRows.length > 0 && (
        <div className="rounded-lg border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/40">
              <tr>
                <th className="text-left p-3">{t.campaign}</th>
                <th className="text-left p-3">{t.account}</th>
                <th className="text-left p-3">{t.status}</th>
                <th className="text-right p-3">{t.spend}</th>
                <th className="text-right p-3">{t.impressions}</th>
                <th className="text-right p-3">{t.clicks}</th>
                <th className="text-right p-3">{t.ctr}</th>
                {canUpdate && <th className="text-right p-3">{t.actions}</th>}
              </tr>
            </thead>
            <tbody>
              {campaignRows.map((row) => (
                <tr key={row.id} className="border-t">
                  <td className="p-3 font-medium">{row.name}</td>
                  <td className="p-3 text-muted-foreground">{row.accountName}</td>
                  <td className="p-3">{campaignStatusLabel(row.status)}</td>
                  <td className="p-3 text-right tabular-nums">{formatAdSpend(row.metrics?.spend, row.currency)}</td>
                  <td className="p-3 text-right tabular-nums">{formatAdCount(row.metrics?.impressions)}</td>
                  <td className="p-3 text-right tabular-nums">{formatAdCount(row.metrics?.clicks)}</td>
                  <td className="p-3 text-right tabular-nums">{formatAdRate(row.metrics?.ctr)}</td>
                  {canUpdate && (
                    <td className="p-3 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={t.actions}>
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openEditDialog(row)}>
                            <Pencil className="mr-2 h-4 w-4" />
                            {t.editCampaign}
                          </DropdownMenuItem>
                          {row.status === 'ACTIVE' ? (
                            <DropdownMenuItem onClick={() => handleStatusChange(row, 'PAUSED')}>
                              <Pause className="mr-2 h-4 w-4" />
                              {t.pauseCampaign}
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem onClick={() => handleStatusChange(row, 'ACTIVE')}>
                              <Play className="mr-2 h-4 w-4" />
                              {t.activateCampaign}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AddAccountDialog open={addingAccount} onOpenChange={setAddingAccount} onAdded={openCreateDialog} />
      <CampaignFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        accounts={accounts.data ?? []}
        campaign={editingCampaign}
      />
    </div>
  );
}
