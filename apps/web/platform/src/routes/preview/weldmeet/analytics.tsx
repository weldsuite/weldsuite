import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmeet/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldmeet/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
