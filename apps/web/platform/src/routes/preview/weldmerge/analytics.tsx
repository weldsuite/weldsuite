import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmerge/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldmerge/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
