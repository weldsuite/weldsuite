import { useState } from 'react';
import { Globe, Loader2, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import type { ReachDomain } from '@weldsuite/app-api-client/schemas/reach';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useDisconnectReachDomain, useReachDomains } from '@/hooks/queries/use-reach-queries';
import { reachErrorMessage } from '@/lib/reach/errors';
import { DnsChecks, DomainStatusBadge } from '../components/status';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { SectionCard } from '@weldsuite/ui/components/section-card';

export function DomainsSection() {
  const t = useTranslations();
  const { can } = usePermissions();
  const domains = useReachDomains();
  const [toDisconnect, setToDisconnect] = useState<ReachDomain | null>(null);
  const disconnect = useDisconnectReachDomain();
  const canDisconnect = can('reach_mailboxes:delete');

  const handleDisconnect = async () => {
    if (!toDisconnect) return;
    try {
      await disconnect.mutateAsync(toDisconnect.id);
      toast.success(t('reach.mailboxes.domains.disconnected'));
    } catch (error) {
      toast.error(reachErrorMessage(error, t));
    }
    setToDisconnect(null);
  };

  return (
    <SectionCard title={t('reach.mailboxes.domains.title')} description={t('reach.mailboxes.domains.description')}>
      {domains.isPending && (
        <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {t('reach.common.loading')}
        </div>
      )}
      {domains.isError && <ErrorState onRetry={() => void domains.refetch()} />}
      {domains.data && domains.data.length === 0 && <EmptyState icon={Globe} title={t('reach.mailboxes.domains.empty')} />}
      {domains.data && domains.data.length > 0 && (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('reach.mailboxes.domains.columns.domain')}</TableHead>
                <TableHead>{t('reach.mailboxes.domains.columns.status')}</TableHead>
                <TableHead>{t('reach.mailboxes.domains.columns.dns')}</TableHead>
                <TableHead className="text-right">{t('reach.mailboxes.domains.columns.mailboxes')}</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">{t('reach.mailboxes.domains.columns.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {domains.data.map((domain) => {
                const hasMailboxes = domain.mailboxCount > 0;
                return (
                  <TableRow key={domain.id}>
                    <TableCell>
                      <p className="font-medium">{domain.name}</p>
                      {domain.lastError && (
                        <p className="max-w-xs truncate text-xs text-destructive" title={domain.lastError}>
                          {t('reach.mailboxes.domains.lastError', { error: domain.lastError })}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>
                      <DomainStatusBadge status={domain.status} />
                    </TableCell>
                    <TableCell>
                      <DnsChecks dns={domain.dnsStatus} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{domain.mailboxCount}</TableCell>
                    <TableCell>
                      {canDisconnect && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          disabled={hasMailboxes}
                          aria-label={t('reach.mailboxes.domains.disconnect')}
                          title={hasMailboxes ? t('reach.mailboxes.domains.hasMailboxes') : t('reach.mailboxes.domains.disconnect')}
                          onClick={() => setToDisconnect(domain)}
                        >
                          <Unplug className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <ConfirmDialog
        open={toDisconnect !== null}
        onOpenChange={(open) => !open && setToDisconnect(null)}
        variant="destructive"
        title={t('reach.mailboxes.domains.disconnectTitle', { domain: toDisconnect?.name ?? '' })}
        description={t('reach.mailboxes.domains.disconnectDescription')}
        confirmLabel={t('reach.mailboxes.domains.disconnect')}
        cancelLabel={t('common.actions.cancel')}
        loading={disconnect.isPending}
        onConfirm={handleDisconnect}
      />
    </SectionCard>
  );
}
