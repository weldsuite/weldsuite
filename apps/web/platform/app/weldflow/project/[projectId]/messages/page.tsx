
import { useParams } from '@/lib/router';
import { MessagesClient } from './messages-client';
import { useProjectMessages } from '@/hooks/queries/use-projects-queries';
import { FlowProjectMessagesSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export default function ProjectMessagesPage() {
  const params = useParams();
  const projectId = params.projectId as string;

  const { data, isLoading, error } = useProjectMessages(projectId);

  if (isLoading) return <FlowProjectMessagesSkeleton />;

  return <MessagesClient projectId={projectId} initialMessages={data?.data || []} error={error ? String(error) : null} />;
}
