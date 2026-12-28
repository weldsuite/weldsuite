'use client';

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Switch } from '@/components/ui/switch';
import { getTranslations } from '@/lib/i18n';
import {
  useWeldAdsAccounts,
  useWeldAdsConnections,
  useUpdateWeldAdsAccount,
  useDeleteWeldAdsConnection,
} from '@/hooks/queries/use-weldads-queries';
import { AdsAccountsSkeleton } from '../skeletons';

export default function WeldAdsAccountsPage() {
  const t = getTranslations('weldads').module;
  const connections = useWeldAdsConnections();
  const accounts = useWeldAdsAccounts(connections.data?.[0]?.id);
  const updateAccount = useUpdateWeldAdsAccount();
  const deleteConnection = useDeleteWeldAdsConnection();
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);

  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);

  const connection = connections.data?.[0];

  const sortedAccounts = useMemo(
    () => [...(accounts.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [accounts.data],
  );

  // The connection comes first, then its accounts: the list is unknown until both are in.
  if (connections.isLoading || (connection && accounts.isLoading)) return <AdsAccountsSkeleton />;

  // Without this a failed request read as "nothing connected".
  const failed = [connections, accounts].filter((query) => query.isError && !query.data);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t.accountsTitle}</h1>
          <p className="text-muted-foreground">{t.accountsDescription}</p>
        </div>
        {connection && (
          <Button
            variant="destructive"
            disabled={deleteConnection.isPending}
            onClick={() => setConfirmingDisconnect(true)}
          >
            {t.disconnect}
          </Button>
        )}
      </div>

      {failed.length > 0 && <ErrorState onRetry={() => failed.forEach((query) => void query.refetch())} />}

      {!connection && failed.length === 0 && <p className="text-muted-foreground">{t.noConnection}</p>}

      {connection && failed.length === 0 && sortedAccounts.length === 0 && (
        <p className="text-muted-foreground">{t.noAccounts}</p>
      )}

      {connection && sortedAccounts.length > 0 && (
        <div className="rounded-lg border divide-y">
          {sortedAccounts.map((account) => (
            <div key={account.id} className="flex items-center justify-between p-4 gap-4">
              <div>
                <div className="font-medium">{account.name}</div>
                <div className="text-sm text-muted-foreground">{account.platformAccountId}</div>
              </div>
              <Switch
                checked={account.isSelected}
                disabled={busyAccountId === account.id || updateAccount.isPending}
                onCheckedChange={async (checked) => {
                  setBusyAccountId(account.id);
                  try {
                    await updateAccount.mutateAsync({ id: account.id, isSelected: checked });
                  } finally {
                    setBusyAccountId(null);
                  }
                }}
              />
            </div>
          ))}
        </div>
      )}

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
