import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/drafts/page';
import { SocialDraftsSkeleton } from '@/app/social/skeletons';

export const Route = createFileRoute('/social/drafts/')({
  component: PageComponent,
  pendingComponent: SocialDraftsSkeleton,
});
