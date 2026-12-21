import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldstash/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
