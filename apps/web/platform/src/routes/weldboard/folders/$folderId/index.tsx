import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldboard/folder-page';
import { OfficeListSkeleton } from '@/components/office-home/skeletons';

export const Route = createFileRoute('/weldboard/folders/$folderId/')({
  component: PageComponent,
  pendingComponent: OfficeListSkeleton,
});
