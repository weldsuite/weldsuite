/**
 * Leaving with unsaved edits: in-app navigation asks first (a confirm dialog),
 * closing or reloading the tab uses the browser's own prompt. Both editors
 * (templates and campaigns) save explicitly, so both use this.
 */

import { useBlocker } from '@tanstack/react-router';
import { useTranslations } from '@weldsuite/i18n/client';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';

export function UnsavedChangesGuard({ dirty }: Readonly<{ dirty: boolean }>) {
  const t = useTranslations();
  const { proceed, reset, status } = useBlocker({
    shouldBlockFn: () => dirty,
    withResolver: true,
    enableBeforeUnload: dirty,
  });

  return (
    <ConfirmDialog
      open={status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) reset?.();
      }}
      variant="destructive"
      title={t('weldbound.editor.unsaved.title')}
      description={t('weldbound.editor.unsaved.description')}
      confirmLabel={t('weldbound.editor.unsaved.leave')}
      cancelLabel={t('weldbound.editor.unsaved.stay')}
      onConfirm={() => proceed?.()}
    />
  );
}
