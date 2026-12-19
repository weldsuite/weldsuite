import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/approvals/page';
import { SocialApprovalsSkeleton } from '@/app/social/skeletons';

export const Route = createFileRoute('/social/approvals/')({
  component: PageComponent,
  pendingComponent: SocialApprovalsSkeleton,
});
