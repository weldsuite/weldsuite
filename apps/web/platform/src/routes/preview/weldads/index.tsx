import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldads/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldads/')({
  staticData: { breadcrumb: { labelKey: 'overview' } },
  component: PageComponent,
});
