import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldhr/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
