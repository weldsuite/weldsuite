import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddocs/folder-page';
import { OfficeListSkeleton } from '@/components/office-home/skeletons';

export const Route = createFileRoute('/welddocs/folders/$folderId/')({
  component: PageComponent,
  pendingComponent: OfficeListSkeleton,
});
