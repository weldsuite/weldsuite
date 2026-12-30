import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldboard/shared-page';
import { OfficeListSkeleton } from '@/components/office-home/skeletons';

export const Route = createFileRoute('/preview/weldboard/shared/')({
  component: PageComponent,
  pendingComponent: OfficeListSkeleton,
});
