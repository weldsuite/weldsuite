import { Navigate } from '@tanstack/react-router';
import { useParams } from '@/lib/router';

/** The old address of a project's task list; the Tasks tab has the list now. */
export default function ProjectListPage() {
  const params = useParams();
  return <Navigate to="/weldflow/project/$projectId/tasks" params={{ projectId: String(params.projectId ?? '') }} replace />;
}
