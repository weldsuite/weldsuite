import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldchat/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldchat/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
