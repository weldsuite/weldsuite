import { useParams } from '@/lib/router';
import { ServerPipelineKanban } from '@/components/weldcrm/pipeline/server-pipeline-kanban';
import { usePipeline } from '@/hooks/queries/use-pipelines-queries';
import { CrmPipelineSkeleton } from '@/app/weldcrm/skeletons';
import { ListLoadError } from '@/app/weldcrm/components/list-load-error';
import { isNotFoundError } from '@/lib/api/is-not-found';
import { useTranslations } from '@weldsuite/i18n/client';

export default function DynamicPipelinePage() {
  const params = useParams();
  const id = params.id as string;
  const t = useTranslations();

  // `isPending`, not `isLoading`: while the persisted query cache restores
  // after a reload the query has no data yet but isn't fetching, and
  // `isLoading` would flash "not found" (TASK-1085).
  const { data, isPending, error, refetch } = usePipeline(id);

  if (isPending) return <CrmPipelineSkeleton />;

  if (error && !data && !isNotFoundError(error)) return <ListLoadError onRetry={() => void refetch()} />;

  if (!data?.data) {
    return <div className="flex items-center justify-center p-8">{t('crm.sidebar.pipelineNotFound')}</div>;
  }

  // A board per pipeline: its search, filters and view settings are its own.
  return <ServerPipelineKanban key={id} pipelineId={id} />;
}
