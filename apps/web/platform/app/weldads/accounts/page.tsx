'use client';

import { useMemo, useState } from 'react';
import { Megaphone, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Switch } from '@/components/ui/switch';
import { getTranslations } from '@/lib/i18n';
import {
  isAddedByHand,
  useWeldAdsAccounts,
  useWeldAdsConnections,
  useUpdateWeldAdsAccount,
  useDeleteWeldAdsAccount,
  useDeleteWeldAdsConnection,
  type AdAccount,
} from '@/hooks/queries/use-weldads-queries';
import { AdsAccountsSkeleton } from '../skeletons';
import { AddAccountDialog } from './add-account-dialog';

export default function WeldAdsAccountsPage() {
  const t = getTranslations('weldads').module;
  const { can } = usePermissions();
  const canUpdate = can('ad_accounts:update');
  const connections = useWeldAdsConnections();
  const accounts = useWeldAdsAccounts();
  const updateAccount = useUpdateWeldAdsAccount();
  const deleteAccount = useDeleteWeldAdsAccount();
  const deleteConnection = useDeleteWeldAdsConnection();
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<AdAccount | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);

  const platformOf = useMemo(
    () => new Map((connections.data ?? []).map((connection) => [connection.id, connection.platform])),
    [connections.data],
  );
  const sortedAccounts = useMemo(
    () => [...(accounts.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [accounts.data],
  );
  // The connection a platform gave earlier: one that holds only accounts added by hand has nothing to disconnect.
  const connection = connections.data?.find((c) => !!c.metaUserId || !!c.metaUserName || !!c.lastSyncAt);

  if (connections.isLoading || accounts.isLoading) return <AdsAccountsSkeleton />;

  // Without this a failed request read as "no ad accounts".
  const failed = [connections, accounts].filter((query) => query.isError && !query.data);

  const addButton = (
    <Button onClick={() => setAdding(true)}>
      <Plus className="mr-2 h-4 w-4" />
      {t.addAccount}
    </Button>
  );

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t.accountsTitle}</h1>
          <p className="text-muted-foreground">{t.accountsDescription}</p>
        </div>
        {canUpdate && (
          <div className="flex gap-2">
            {connection && (
              <Button
                variant="destructive"
                disabled={deleteConnection.isPending}
                onClick={() => setConfirmingDisconnect(true)}
              >
                {t.disconnect}
              </Button>
            )}
            {sortedAccounts.length > 0 && addButton}
          </div>
        )}
      </div>

      {failed.length > 0 && <ErrorState onRetry={() => failed.forEach((query) => void query.refetch())} />}

      {failed.length === 0 && sortedAccounts.length === 0 && (
        <EmptyState
          icon={Megaphone}
          title={t.noAccounts}
          description={t.planningOnly}
          action={canUpdate ? addButton : undefined}
        />
      )}

      {sortedAccounts.length > 0 && (
        <div className="rounded-lg border divide-y">
          {sortedAccounts.map((account) => {
            const platform = platformOf.get(account.connectionId);
            const details = [
              platform && t.platforms[platform],
              account.currency,
              !isAddedByHand(account) && account.platformAccountId,
            ].filter(Boolean);
            return (
              <div key={account.id} className="flex items-center justify-between p-4 gap-4">
                <div className="min-w-0">
                  <div className="truncate font-medium">{account.name}</div>
                  <div className="text-sm text-muted-foreground">{details.join(' · ')}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {canUpdate && isAddedByHand(account) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`${t.removeAccount}: ${account.name}`}
                      onClick={() => setRemoving(account)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                  <Switch
                    aria-label={account.name}
                    checked={account.isSelected}
                    disabled={!canUpdate || busyAccountId === account.id || updateAccount.isPending}
                    onCheckedChange={async (checked) => {
                      setBusyAccountId(account.id);
                      try {
                        await updateAccount.mutateAsync({ id: account.id, isSelected: checked });
                      } catch (error) {
                        toast.error(error instanceof Error ? error.message : getTranslations('common').welcome.somethingWentWrong);
                      } finally {
                        setBusyAccountId(null);
                      }
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AddAccountDialog open={adding} onOpenChange={setAdding} />
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        variant="destructive"
        title={t.removeAccountTitle.replace('{name}', () => removing?.name ?? '')}
        description={t.removeAccountDescription}
        confirmLabel={t.removeAccount}
        onConfirm={async () => {
          if (!removing) return;
          try {
            await deleteAccount.mutateAsync(removing.id);
            setRemoving(null);
            toast.success(t.accountRemoved);
          } catch {
            toast.error(t.accountRemoveFailed);
          }
        }}
      />
      {connection && (
        <ConfirmDialog
          open={confirmingDisconnect}
          onOpenChange={setConfirmingDisconnect}
          variant="destructive"
          title={t.disconnectTitle}
          description={`${t.disconnectDescription} ${t.disconnectNoReconnect}`}
          confirmLabel={t.disconnect}
          onConfirm={async () => {
            try {
              await deleteConnection.mutateAsync(connection.id);
              setConfirmingDisconnect(false);
              toast.success(t.disconnectSuccess);
            } catch {
              toast.error(t.disconnectFailed);
            }
          }}
        />
      )}
    </div>
  );
}
