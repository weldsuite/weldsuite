import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/projects/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldpass/projects/')({
  staticData: { breadcrumb: { labelKey: 'projects' } },
  component: PageComponent,
});
