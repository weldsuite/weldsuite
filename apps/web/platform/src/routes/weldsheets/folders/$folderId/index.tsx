import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsheets/folder-page';
import { OfficeListSkeleton } from '@/components/office-home/skeletons';

export const Route = createFileRoute('/weldsheets/folders/$folderId/')({
  component: PageComponent,
  pendingComponent: OfficeListSkeleton,
});
