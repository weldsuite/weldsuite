import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/campaign-editor/page';
import '@/lib/breadcrumbs/types';
import { BoundCampaignEditorSkeleton } from '@/app/weldbound/skeletons';

export const Route = createFileRoute('/weldbound/campaigns/new')({
  staticData: { breadcrumb: { labelKey: 'new' } },
  component: PageComponent,
  pendingComponent: BoundCampaignEditorSkeleton,
});
