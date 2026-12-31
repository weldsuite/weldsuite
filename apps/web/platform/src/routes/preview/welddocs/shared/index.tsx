import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddocs/shared-page';
import { OfficeListSkeleton } from '@/components/office-home/skeletons';

export const Route = createFileRoute('/preview/welddocs/shared/')({
  component: PageComponent,
  pendingComponent: OfficeListSkeleton,
});
