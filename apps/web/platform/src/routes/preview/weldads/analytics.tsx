import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldads/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldads/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
