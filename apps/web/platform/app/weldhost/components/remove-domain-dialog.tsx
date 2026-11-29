import { toast } from 'sonner';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useDeleteDomain } from '@/hooks/queries/use-host-queries';
import { hostErrorMessage } from '@/app/weldhost/lib/weldreach';
import { useI18n } from '@/lib/i18n/provider';

interface RemoveDomainDialogProps {
  /** The domain to remove; the dialog is open while this is set. */
  domain: { id: string; fullDomain?: string | null; name?: string | null } | null;
  onOpenChange: (open: boolean) => void;
  /** Called after the domain was removed (close the panel, go back to the list). */
  onRemoved?: () => void;
}

/** Confirm, remove, toast: the one "Remove domain" flow of the list and the detail. */
export function RemoveDomainDialog({ domain, onOpenChange, onRemoved }: Readonly<RemoveDomainDialogProps>) {
  const { t } = useI18n();
  const td = t.host.domainDetail;
  const deleteDomain = useDeleteDomain();
  const domainName = domain ? domain.fullDomain || domain.name || '' : '';

  const confirm = async () => {
    if (!domain) return;
    try {
      await deleteDomain.mutateAsync(domain.id);
      toast.success(td.domainRemoved.replace('{domain}', domainName));
      onOpenChange(false);
      onRemoved?.();
    } catch (err) {
      toast.error(hostErrorMessage(err, td.failedToRemoveDomain, t.host.weldReach));
    }
  };

  return (
    <ConfirmDialog
      open={domain !== null}
      onOpenChange={onOpenChange}
      title={td.removeDomainTitle.replace('{domain}', domainName)}
      description={td.removeDomainDescription}
      confirmLabel={td.removeDomain}
      variant="destructive"
      loading={deleteDomain.isPending}
      onConfirm={confirm}
    />
  );
}
