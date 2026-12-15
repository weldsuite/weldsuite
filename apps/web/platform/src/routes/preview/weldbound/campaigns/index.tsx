import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/campaigns/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldbound/campaigns/')({
  staticData: { breadcrumb: { labelKey: 'campaigns' } },
  component: PageComponent,
});
