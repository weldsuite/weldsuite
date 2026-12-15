import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/overview/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldbound/')({
  staticData: { breadcrumb: { labelKey: 'overview' } },
  component: PageComponent,
});
