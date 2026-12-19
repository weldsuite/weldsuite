import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/accounts/page';
import { SocialAccountsSkeleton } from '@/app/social/skeletons';

export const Route = createFileRoute('/social/accounts/')({
  component: PageComponent,
  pendingComponent: SocialAccountsSkeleton,
});
