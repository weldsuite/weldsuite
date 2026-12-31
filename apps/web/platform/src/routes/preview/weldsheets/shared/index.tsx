import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsheets/shared-page';
import { OfficeListSkeleton } from '@/components/office-home/skeletons';

export const Route = createFileRoute('/preview/weldsheets/shared/')({
  component: PageComponent,
  pendingComponent: OfficeListSkeleton,
});
