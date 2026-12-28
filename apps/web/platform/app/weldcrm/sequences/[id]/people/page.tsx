
import { useParams } from '@/lib/router';
import { ListLoadError } from '@/app/weldcrm/components/list-load-error';
import { isNotFoundError } from '@/lib/api/is-not-found';
import { CrmSequencePeopleSkeleton } from '@/app/weldcrm/skeletons';
import { useSequence } from '@/hooks/queries/use-sequences-queries';
import { SequencePeopleClient } from './people-client';
import { getTranslations } from '@/lib/i18n';

export default function SequencePeoplePage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const t = getTranslations('crm');

  const { data: sequenceData, isLoading: seqLoading, error, refetch } = useSequence(id);

  if (seqLoading) {
    return <CrmSequencePeopleSkeleton />;
  }

  if (error && !sequenceData && !isNotFoundError(error)) return <ListLoadError onRetry={() => void refetch()} />;

  const sequence = sequenceData?.data;

  if (!sequence) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-muted-foreground">{t.sequencePeoplePage.notFound}</p>
      </div>
    );
  }

  return (
    <SequencePeopleClient sequence={sequence} />
  );
}
