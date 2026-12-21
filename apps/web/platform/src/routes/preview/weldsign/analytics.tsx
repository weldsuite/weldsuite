import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsign/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldsign/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
