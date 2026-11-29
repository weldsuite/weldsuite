import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/projects/[projectId]/sync/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldpass/projects/$projectId/sync/')({
  staticData: { breadcrumb: { labelKey: 'sync' } },
  component: PageComponent,
});
