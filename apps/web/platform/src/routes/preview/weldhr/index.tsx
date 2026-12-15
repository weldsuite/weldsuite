import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldhr/')({
  staticData: { breadcrumb: { labelKey: 'dashboard' } },
  component: PageComponent,
});
