import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/invite/accept/page';
import { InviteSkeleton } from '@/app/invite/skeletons';

export const Route = createFileRoute('/invite/accept/')({
  component: PageComponent,
  pendingComponent: InviteSkeleton,
});
