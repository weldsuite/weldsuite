import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/campaign-report/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldbound/campaigns/$campaignId/report')({
  staticData: { breadcrumb: { labelKey: 'report' } },
  component: PageComponent,
});
