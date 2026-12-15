import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/campaign-editor/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldbound/campaigns/$campaignId/')({
  staticData: { breadcrumb: { labelKey: 'campaigns', href: '/weldbound/campaigns' } },
  component: PageComponent,
});
