import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/[projectId]/audit/page';
import '@/lib/breadcrumbs/types';
import { PassProjectAuditSkeleton } from '@/app/weldpass/skeletons';

export const Route = createFileRoute('/weldpass/projects/$projectId/audit/')({
  staticData: { breadcrumb: { labelKey: 'auditLog' } },
  component: PageComponent,
  pendingComponent: PassProjectAuditSkeleton,
});
