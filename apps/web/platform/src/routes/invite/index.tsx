import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/invite/page';
import { InviteSkeleton } from '@/app/invite/skeletons';

export const Route = createFileRoute('/invite/')({
  component: PageComponent,
  pendingComponent: InviteSkeleton,
});
