
import { useParams } from '@/lib/router';
import { ProjectWorkloadClient } from './workload-client';
import { useProjectWorkload } from '@/hooks/queries/use-projects-queries';
import { FlowProjectGanttSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export default function ProjectWorkloadPage() {
  const params = useParams();
  const projectId = params.projectId as string;

  const { data, isLoading, error } = useProjectWorkload(projectId);

  if (isLoading) return <FlowProjectGanttSkeleton />;

  return <ProjectWorkloadClient initialData={data?.data ?? null} error={error ? String(error) : null} projectId={projectId} />;
}
