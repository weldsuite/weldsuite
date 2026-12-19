import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/auth/sso-callback/page';
import { AuthMessageSkeleton } from '@/app/auth/skeletons';

export const Route = createFileRoute('/auth/sso-callback/')({
  component: PageComponent,
  pendingComponent: AuthMessageSkeleton,
});
