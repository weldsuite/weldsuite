import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldads/campaigns/page';
import { AdsCampaignsSkeleton } from '@/app/weldads/skeletons';

export const Route = createFileRoute('/weldads/campaigns/')({
  staticData: { breadcrumb: { labelKey: 'campaigns' } },
  component: PageComponent,
  pendingComponent: AdsCampaignsSkeleton,
});
