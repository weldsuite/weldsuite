import { toast } from 'sonner';
import type { ProjectRelease } from '@weldsuite/app-api-client/schemas/flow-agile';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useDeleteRelease } from '@/hooks/queries/use-flow-agile-queries';
import { useI18n } from '@/lib/i18n/provider';
import { apiMessage } from '../../../close/_lib/api-error';

/** Asks before a release is deleted; its items stay in the project. */
export function DeleteReleaseDialog({
  projectId,
  release,
  onClose,
  onDeleted,
}: Readonly<{ projectId: string; release: ProjectRelease | null; onClose: () => void; onDeleted?: () => void }>) {
  const { t, format } = useI18n();
  const copy = t.flowReleases.delete;
  const remove = useDeleteRelease(projectId);
  const confirm = async () => {
    if (!release) return;
    try {
      await remove.mutateAsync(release.id);
      toast.success(copy.deleted);
      onDeleted?.();
    } catch (error) {
      toast.error(apiMessage(error, copy.failed));
    } finally {
      onClose();
    }
  };
  return (
    <ConfirmDialog
      open={release !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={format(copy.title, { name: release?.name ?? '' })}
      description={copy.description}
      confirmLabel={t.flowReleases.actions.delete}
      cancelLabel={t.flowAgile.shared.cancel}
      variant="destructive"
      loading={remove.isPending}
      onConfirm={confirm}
    />
  );
}
