import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/shared-tabs/page';
import { SharedTabsSkeleton } from '@/app/shared-tabs/skeletons';

export const Route = createFileRoute('/shared-tabs')({
  component: PageComponent,
  pendingComponent: SharedTabsSkeleton,
});
