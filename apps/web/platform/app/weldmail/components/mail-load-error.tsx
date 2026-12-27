import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useI18n } from '@/lib/i18n/provider';

/**
 * The mailboxes couldn't be loaded. Shown instead of the "no mailbox yet"
 * screens, which a failed request says nothing about.
 */
export function MailLoadError({ onRetry }: Readonly<{ onRetry: () => void }>) {
  const { t } = useI18n();
  return (
    <div className="flex h-full items-center justify-center p-6">
      <ErrorState
        message={t.mail.shared.failedToLoadMail}
        onRetry={onRetry}
        retryLabel={t.common.actions.retry}
        className="w-full max-w-sm"
      />
    </div>
  );
}
