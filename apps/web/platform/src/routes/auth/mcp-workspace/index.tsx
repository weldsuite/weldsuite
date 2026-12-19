import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/auth/mcp-workspace/page';
import { AuthWorkspaceChooserSkeleton } from '@/app/auth/skeletons';

export const Route = createFileRoute('/auth/mcp-workspace/')({
  component: PageComponent,
  pendingComponent: AuthWorkspaceChooserSkeleton,
});
