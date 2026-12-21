import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldforms/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
