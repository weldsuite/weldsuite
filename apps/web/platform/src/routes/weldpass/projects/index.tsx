import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/page';
import '@/lib/breadcrumbs/types';
import { PassListSkeleton } from '@/app/weldpass/skeletons';

export const Route = createFileRoute('/weldpass/projects/')({
  staticData: { breadcrumb: { labelKey: 'projects' } },
  component: PageComponent,
  pendingComponent: PassListSkeleton,
});
