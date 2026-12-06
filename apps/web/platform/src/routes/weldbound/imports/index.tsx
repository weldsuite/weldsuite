import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/imports/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldbound/imports/')({
  staticData: { breadcrumb: { labelKey: 'imports' } },
  component: PageComponent,
});
