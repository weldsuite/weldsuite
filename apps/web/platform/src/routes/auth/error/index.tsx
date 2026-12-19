import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/auth/error/page';
import { AuthMessageSkeleton } from '@/app/auth/skeletons';

export const Route = createFileRoute('/auth/error/')({
  component: PageComponent,
  pendingComponent: AuthMessageSkeleton,
});
