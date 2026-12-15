import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldads/campaigns/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldads/campaigns/')({
  staticData: { breadcrumb: { labelKey: 'campaigns' } },
  component: PageComponent,
});
