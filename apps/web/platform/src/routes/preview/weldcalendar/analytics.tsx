import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcalendar/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldcalendar/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
