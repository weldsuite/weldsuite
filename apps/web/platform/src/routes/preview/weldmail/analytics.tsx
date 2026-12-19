import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldmail/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
