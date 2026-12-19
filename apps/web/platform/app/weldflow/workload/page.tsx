
import { useProjectWorkload } from '@/hooks/queries/use-projects-queries';
import { WorkloadClient } from './workload-client';
import { FlowWorkloadSkeleton } from '@/app/weldflow/skeletons';

export default function WorkloadPage() {
  const { data, isLoading, error } = useProjectWorkload();

  if (isLoading) return <FlowWorkloadSkeleton />;

  return <WorkloadClient initialData={data?.data ?? null} error={error ? String(error) : null} />;
}
