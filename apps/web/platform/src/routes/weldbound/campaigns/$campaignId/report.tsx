import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/campaign-report/page';
import '@/lib/breadcrumbs/types';
import { BoundCampaignReportSkeleton } from '@/app/weldbound/skeletons';

export const Route = createFileRoute('/weldbound/campaigns/$campaignId/report')({
  staticData: { breadcrumb: { labelKey: 'report' } },
  component: PageComponent,
  pendingComponent: BoundCampaignReportSkeleton,
});
