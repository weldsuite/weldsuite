import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcall/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldcall/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
