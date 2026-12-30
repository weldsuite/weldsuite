import { useBlocker } from '@tanstack/react-router';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useI18n } from '@/lib/i18n/provider';
import type { Writer } from './use-writer';

/** Asks before the page is left with something written that is not saved. */
export function LeaveGuard({ writer, title, description }: Readonly<{ writer: Writer; title: string; description: string }>) {
  const { t } = useI18n();
  const tw = t.weldsign.editor.write;
  const { proceed, reset, status } = useBlocker({ shouldBlockFn: writer.losesWork, withResolver: true, enableBeforeUnload: writer.losesWork });
  return (
    <ConfirmDialog
      open={status === 'blocked'}
      onOpenChange={(open) => !open && reset?.()}
      title={title}
      description={description}
      confirmLabel={tw.leave}
      cancelLabel={tw.stay}
      variant="destructive"
      onConfirm={() => proceed?.()}
    />
  );
}
