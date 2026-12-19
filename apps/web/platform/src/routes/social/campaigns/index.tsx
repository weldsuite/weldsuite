import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/campaigns/page';
import { SocialCampaignsSkeleton } from '@/app/social/skeletons';

export const Route = createFileRoute('/social/campaigns/')({
  component: PageComponent,
  pendingComponent: SocialCampaignsSkeleton,
});
