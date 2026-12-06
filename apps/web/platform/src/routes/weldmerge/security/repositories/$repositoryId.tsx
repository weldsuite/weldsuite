import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmerge/security/repositories/[repositoryId]/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldmerge/security/repositories/$repositoryId')({
  staticData: { breadcrumb: { labelKey: 'dependencies' } },
  component: PageComponent,
});
