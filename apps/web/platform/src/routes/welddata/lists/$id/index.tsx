import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddata/lists/[id]/page';
import { DataListSkeleton } from '@/app/welddata/skeletons';

export const Route = createFileRoute('/welddata/lists/$id/')({
  component: PageComponent,
  pendingComponent: DataListSkeleton,
});
