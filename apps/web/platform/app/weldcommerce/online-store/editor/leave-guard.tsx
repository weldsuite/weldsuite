/**
 * Leaving the store editor (the back arrow, the browser's back button, a link):
 * the last change is saved first. When that does not work, a dialog asks
 * whether to leave without it. Closing the tab is `useAutosave`'s own prompt.
 */

import { useBlocker } from '@tanstack/react-router';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { getTranslations } from '@/lib/i18n';

export function EditorLeaveGuard({ saveBeforeLeaving }: Readonly<{ saveBeforeLeaving: () => Promise<boolean> }>) {
  const t = getTranslations('common').unsavedChanges;
  const { proceed, reset, status } = useBlocker({
    // Another template or page to edit only changes the query: the editor and its changes stay.
    shouldBlockFn: async ({ current, next }) => current.pathname !== next.pathname && !(await saveBeforeLeaving()),
    withResolver: true,
    enableBeforeUnload: false,
  });

  return (
    <ConfirmDialog
      open={status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) reset?.();
      }}
      variant="destructive"
      title={t.title}
      description={t.description}
      confirmLabel={t.leave}
      cancelLabel={t.stay}
      onConfirm={() => proceed?.()}
    />
  );
}
