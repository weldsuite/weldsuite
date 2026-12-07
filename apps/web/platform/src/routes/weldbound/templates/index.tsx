import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/templates/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldbound/templates/')({
  staticData: { breadcrumb: { labelKey: 'templates' } },
  component: PageComponent,
});
