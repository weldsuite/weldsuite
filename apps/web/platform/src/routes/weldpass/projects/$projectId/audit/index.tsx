import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/projects/[projectId]/audit/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldpass/projects/$projectId/audit/')({
  staticData: { breadcrumb: { labelKey: 'auditLog' } },
  component: PageComponent,
});
