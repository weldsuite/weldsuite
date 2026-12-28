
import { useAllSequences } from '@/hooks/queries/use-sequences-queries';
import { ListLoadError } from '@/app/weldcrm/components/list-load-error';
import { SequencesListClient } from './components/sequences-list-client';
import { CrmSequencesSkeleton } from '@/app/weldcrm/skeletons';

export default function SequencesPage() {
  // Every page of sequences: the list searches and filters on the client.
  const { data, isLoading, isError, refetch } = useAllSequences();

  if (isError && !data) return <ListLoadError onRetry={() => void refetch()} />;

  // `!data` also covers the persisted-query-client restore window, where the
  // query is paused (isLoading === false) but data hasn't rehydrated yet.
  // Without it we'd mount the list with an empty array, and the client's
  // initial-state snapshot would stick on empty even after the cache restores.
  if (isLoading || !data) {
    return <CrmSequencesSkeleton />;
  }

  return (
    <SequencesListClient
      initialSequences={data?.data || []}
      total={data?.pagination?.totalCount || 0}
    />
  );
}
