import { Loader2, Link2, Unlink } from 'lucide-react';
import { format as formatDate } from 'date-fns';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { useSocialAccounts, useDisconnectSocialAccount } from '@/hooks/queries/use-social-queries';
import type { SocialAccount } from '@weldsuite/app-api-client/domains/social';
import { SocialPlatformIcon } from '@/components/social/social-platform-icon';

export function AccountsClient() {
  const { t } = useI18n();
  const st = useTranslations();
  const { data, isLoading } = useSocialAccounts();
  const disconnectAccount = useDisconnectSocialAccount();

  const accounts = data?.data || [];

  const handleDisconnect = async (id: string) => {
    try {
      await disconnectAccount.mutateAsync(id);
      toast.success(t.social.messages.accountDisconnected);
    } catch {
      // ignore
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t.social.accounts.title}</h1>
      </div>

      {accounts.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-40 text-muted-foreground gap-2">
          <Link2 className="h-8 w-8 opacity-20" />
          <p className="text-sm">{t.social.accounts.noAccounts}</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {accounts.map((account: SocialAccount) => (
            <Card key={account.id}>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <div className="flex items-center gap-2">
                  {/* Decorative — the account name sits right beside it. */}
                  <SocialPlatformIcon platform={account.platform} colored className="h-5 w-5" />
                  <div>
                    <CardTitle className="text-base">{account.name}</CardTitle>
                    {account.username && (
                      <p className="text-xs text-muted-foreground">@{account.username}</p>
                    )}
                  </div>
                </div>
                <Badge
                  variant={account.status === 'active' ? 'default' : 'destructive'}
                  className="text-xs"
                >
                  {account.status === 'active' ? t.social.accounts.active : account.status}
                </Badge>
              </CardHeader>
              <CardContent>
                {account.lastSyncAt && (
                  <p className="text-xs text-muted-foreground mb-3">
                    {st('sweep.miscA.socialAccounts.lastSynced', { date: formatDate(new Date(account.lastSyncAt), 'MMM d, h:mm a') })}
                  </p>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive hover:text-destructive"
                  onClick={() => handleDisconnect(account.id)}
                  disabled={disconnectAccount.isPending}
                >
                  <Unlink className="h-3.5 w-3.5 mr-1.5" />
                  {t.social.accounts.disconnectAccount}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
