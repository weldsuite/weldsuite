import { useEffect, useState } from 'react';
import { ExternalLink, Link2, Plus, Trash2 } from 'lucide-react';
import { format as formatDate } from 'date-fns';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter, useSearchParams } from '@/lib/router';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import {
  useConnectSocialAccount,
  useDisconnectSocialAccount,
  useSocialAccounts,
  useSocialApps,
} from '@/hooks/queries/use-social-queries';
import type { SocialAccount, SocialApp } from '@weldsuite/app-api-client/domains/social';
import { SocialPlatformIcon } from '@/components/social/social-platform-icon';
import { AddAccountDialog } from '../components/add-account-dialog';
import { isConnected, isMediaUrl, toastError, wordsFor } from '../lib/feedback';
import { SocialAccountsSkeleton } from '../skeletons';

/** Says how connecting went once the network has sent the member back, and cleans the address. */
function useConnectOutcome() {
  const { t, format } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const connected = params.get('connected');
  const error = params.get('connectError');
  useEffect(() => {
    if (!connected && !error) return;
    const words = t.social.publishing;
    // One id: React runs the effect twice in development.
    if (error) {
      toast.error(words.connectFailed, {
        id: 'social-connect',
        description: Object.hasOwn(words.connectErrors, error) ? wordsFor(words.connectErrors, error) : undefined,
      });
    } else {
      toast.success(format(words.connectedCount, { count: Number(connected) || 1 }), { id: 'social-connect' });
    }
    router.replace('/social/accounts');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per answer, not per language or router
  }, [connected, error]);
}

function AccountStatusBadge({ account, publishes }: Readonly<{ account: SocialAccount; publishes: boolean }>) {
  const { t } = useI18n();
  const words = t.social.publishing;
  if (isConnected(account)) {
    return account.status === 'active' ? (
      <Badge variant="success">{words.connected}</Badge>
    ) : (
      <Badge variant="warning">{words.reconnect}</Badge>
    );
  }
  if (publishes) return <Badge variant="secondary">{words.planning}</Badge>;
  return (
    <Badge variant={account.status === 'active' ? 'success' : 'destructive'}>
      {account.status === 'active' ? t.social.accounts.active : account.status}
    </Badge>
  );
}

export function AccountsClient() {
  const { t, format } = useI18n();
  const st = useTranslations();
  const { can } = usePermissions();
  const { data, isLoading, isError, refetch } = useSocialAccounts();
  const removeAccount = useDisconnectSocialAccount();
  const { data: appsData } = useSocialApps();
  const connect = useConnectSocialAccount();
  useConnectOutcome();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<SocialAccount | null>(null);

  const accounts = data?.data || [];
  const canAdd = can('posts:create');
  const canRemove = can('posts:delete');
  const apps = appsData?.data ?? [];

  const startConnecting = async (app: SocialApp['id']) => {
    try {
      await connect.mutateAsync(app);
    } catch (err) {
      toastError(t.social.publishing.connectFailed, err);
    }
  };

  const connectButtons = apps.map((app) => (
    <Button key={app.id} size="sm" disabled={connect.isPending} onClick={() => void startConnecting(app.id)}>
      <Link2 className="h-4 w-4" />
      {app.id === 'meta' ? t.social.publishing.connectMeta : t.social.publishing.connectLinkedin}
    </Button>
  ));

  const addButton = (
    <Button size="sm" variant={apps.length > 0 ? 'outline' : 'default'} onClick={() => setAdding(true)}>
      <Plus className="h-4 w-4" />
      {t.social.accounts.addAccount}
    </Button>
  );

  if (isLoading) {
    return <SocialAccountsSkeleton />;
  }

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t.social.accounts.title}</h1>
          <p className="text-sm text-muted-foreground">
            {apps.length > 0 ? t.social.publishing.publishingHint : t.social.accounts.planningOnly}
          </p>
        </div>
        {canAdd && accounts.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2">
            {connectButtons}
            {addButton}
          </div>
        )}
      </div>

      {isError && !data && <ErrorState onRetry={() => void refetch()} />}
      {data && accounts.length === 0 && (
        <EmptyState
          icon={Link2}
          title={t.social.accounts.noAccounts}
          action={
            canAdd ? (
              <div className="flex flex-wrap justify-center gap-2">
                {connectButtons}
                {addButton}
              </div>
            ) : undefined
          }
        />
      )}
      {accounts.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {accounts.map((account) => (
            <Card key={account.id}>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <div className="flex min-w-0 items-center gap-2">
                  {/* Decorative: the account name sits right beside it. */}
                  <SocialPlatformIcon platform={account.platform} colored className="h-5 w-5 shrink-0" />
                  <div className="min-w-0">
                    <CardTitle className="truncate text-base">{account.name}</CardTitle>
                    {account.username && (
                      <p className="truncate text-xs text-muted-foreground">@{account.username}</p>
                    )}
                  </div>
                </div>
                <AccountStatusBadge account={account} publishes={apps.length > 0} />
              </CardHeader>
              <CardContent>
                {account.lastSyncAt && (
                  <p className="text-xs text-muted-foreground mb-3">
                    {st('sweep.miscA.socialAccounts.lastSynced', { date: formatDate(new Date(account.lastSyncAt), 'MMM d, h:mm a') })}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {account.profileUrl && isMediaUrl(account.profileUrl) && (
                    <Button asChild size="sm" variant="outline">
                      <a href={account.profileUrl} target="_blank" rel="noopener noreferrer">
                        <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                        {t.social.accounts.openProfile}
                      </a>
                    </Button>
                  )}
                  {canRemove && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setRemoving(account)}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                      {t.social.accounts.disconnectAccount}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <AddAccountDialog open={adding} onOpenChange={setAdding} />
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        variant="destructive"
        title={format(t.social.accounts.removeTitle, { name: removing?.name ?? '' })}
        description={t.social.accounts.removeDescription}
        confirmLabel={t.social.accounts.disconnectAccount}
        onConfirm={async () => {
          if (!removing) return;
          try {
            await removeAccount.mutateAsync(removing.id);
            setRemoving(null);
            toast.success(t.social.messages.accountDisconnected);
          } catch (err) {
            toastError(t.social.messages.accountRemoveFailed, err);
          }
        }}
      />
    </div>
  );
}
