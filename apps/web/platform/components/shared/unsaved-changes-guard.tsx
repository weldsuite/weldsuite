/**
 * Leaving with unsaved edits: in-app navigation asks first (a confirm dialog),
 * closing or reloading the tab uses the browser's own prompt. Both editors
 * (templates and campaigns) save explicitly, so both use this.
 */

import { useBlocker } from '@tanstack/react-router';
import { useTranslations } from '@weldsuite/i18n/client';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';

interface UnsavedChangesGuardProps {
  dirty: boolean;
  /** Which moves to ask about, by their paths; all of them when left out. */
  asksFor?: (current: string, next: string) => boolean;
}

export function UnsavedChangesGuard({ dirty, asksFor }: Readonly<UnsavedChangesGuardProps>) {
  const t = useTranslations();
  const { proceed, reset, status } = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && (asksFor?.(current.pathname, next.pathname) ?? true),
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
      title={t('common.unsavedChanges.title')}
      description={t('common.unsavedChanges.description')}
      confirmLabel={t('common.unsavedChanges.leave')}
      cancelLabel={t('common.unsavedChanges.stay')}
      onConfirm={() => proceed?.()}
    />
  );
}
