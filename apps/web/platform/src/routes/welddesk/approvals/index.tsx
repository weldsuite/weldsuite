import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/approvals/page';
import { DeskApprovalsSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/approvals/')({
  component: PageComponent,
  pendingComponent: DeskApprovalsSkeleton,
});
