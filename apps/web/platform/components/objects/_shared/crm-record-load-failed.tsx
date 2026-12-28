import { useTranslations } from '@weldsuite/i18n/client';
import { RecordLoadFailed } from '@/components/objects/_shared/record-panel-parts';
import { isNotFoundError } from '@/lib/api/is-not-found';

/** The body of a company, person or deal panel whose record is gone or could not be read. */
export function CrmRecordLoadFailed({ error, onRetry }: Readonly<{ error: unknown; onRetry: () => void }>) {
  const t = useTranslations();
  const notFound = isNotFoundError(error);
  return (
    <RecordLoadFailed
      notFound={notFound}
      message={t(notFound ? 'sweep.entities.recordNotFound' : 'sweep.entities.recordLoadFailed')}
      retryLabel={t('crm.listPage.retry')}
      onRetry={onRetry}
    />
  );
}
