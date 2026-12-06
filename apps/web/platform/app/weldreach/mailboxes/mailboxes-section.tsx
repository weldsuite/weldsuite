import { useState } from 'react';
import { Loader2, Mailbox, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import type { ReachMailbox } from '@weldsuite/app-api-client/schemas/reach';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useDeleteReachMailbox, useReachMailboxes } from '@/hooks/queries/use-reach-queries';
import { reachErrorMessage } from '@/lib/reach/errors';
import { useReachFormat } from '@/lib/reach/format';
import { MailboxStatusBadge, WarmupSummary } from '../components/status';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { warmupCopyParams } from '../lib/warmup';

export function MailboxesSection() {
  const t = useTranslations();
  const format = useReachFormat();
  const { can } = usePermissions();
  const mailboxes = useReachMailboxes();
  const [toDelete, setToDelete] = useState<ReachMailbox | null>(null);
  const remove = useDeleteReachMailbox();
  const canDelete = can('reach_mailboxes:delete');

  const visible = (mailboxes.data ?? []).filter((mailbox) => mailbox.status !== 'deleted');

  const handleDelete = async () => {
    if (!toDelete) return;
    try {
      await remove.mutateAsync(toDelete.id);
      toast.success(t('reach.mailboxes.delete.deleted'));
    } catch (error) {
      toast.error(reachErrorMessage(error, t));
    }
    setToDelete(null);
  };

  return (
    <SectionCard title={t('reach.mailboxes.list.title')} description={t('reach.mailboxes.list.description', warmupCopyParams())}>
      {mailboxes.isPending && (
        <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {t('reach.common.loading')}
        </div>
      )}
      {mailboxes.isError && <ErrorState onRetry={() => void mailboxes.refetch()} />}
      {mailboxes.data && visible.length === 0 && (
        <EmptyState icon={Mailbox} title={t('reach.mailboxes.list.empty')} description={t('reach.mailboxes.list.noProvider')} />
      )}
      {visible.length > 0 && (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('reach.mailboxes.list.columns.mailbox')}</TableHead>
                <TableHead>{t('reach.mailboxes.list.columns.type')}</TableHead>
                <TableHead>{t('reach.mailboxes.list.columns.status')}</TableHead>
                <TableHead>{t('reach.mailboxes.list.columns.warmup')}</TableHead>
                <TableHead className="text-right">{t('reach.mailboxes.list.columns.sent')}</TableHead>
                <TableHead>{t('reach.mailboxes.list.columns.lastSent')}</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">{t('reach.mailboxes.list.columns.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((mailbox) => {
                const cap = Math.min(mailbox.rampCurrent, mailbox.dailyCap);
                return (
                  <TableRow key={mailbox.id}>
                    <TableCell>
                      <p className="font-medium">{mailbox.email}</p>
                      <p className="text-xs text-muted-foreground">
                        {mailbox.firstName} {mailbox.lastName}
                      </p>
                      {mailbox.pausedReason && (
                        <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                          {t('reach.mailboxes.list.pausedReason', { reason: mailbox.pausedReason })}
                        </p>
                      )}
                      {mailbox.lastError && (
                        <p className="mt-1 max-w-xs truncate text-xs text-destructive" title={mailbox.lastError}>
                          {t('reach.mailboxes.list.errorReason', { error: mailbox.lastError })}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{t(`reach.mailboxTypes.${mailbox.type}`)}</TableCell>
                    <TableCell>
                      <MailboxStatusBadge status={mailbox.status} />
                    </TableCell>
                    <TableCell>
                      <WarmupSummary mailbox={mailbox} />
                    </TableCell>
                    <TableCell
                      className="text-right tabular-nums"
                      title={t('reach.mailboxes.list.sentTodayHint', { cap, max: mailbox.dailyCap })}
                    >
                      {t('reach.mailboxes.list.sentToday', { sent: mailbox.sentToday, cap })}
                    </TableCell>
                    <TableCell className={mailbox.lastSentAt ? 'whitespace-nowrap tabular-nums' : 'whitespace-nowrap text-muted-foreground'}>
                      {mailbox.lastSentAt ? format.relative(mailbox.lastSentAt) : t('reach.common.never')}
                    </TableCell>
                    <TableCell>
                      {canDelete && mailbox.status !== 'deleting' && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          aria-label={t('reach.mailboxes.actions.delete')}
                          title={t('reach.mailboxes.actions.delete')}
                          onClick={() => setToDelete(mailbox)}
                        >
                          <Trash2 className="h-4 w-4" />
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
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        variant="destructive"
        title={t('reach.mailboxes.delete.title', { email: toDelete?.email ?? '' })}
        description={t('reach.mailboxes.delete.description')}
        confirmLabel={t('reach.mailboxes.delete.confirm')}
        cancelLabel={t('common.actions.cancel')}
        loading={remove.isPending}
        onConfirm={handleDelete}
      />
    </SectionCard>
  );
}
