import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/people/page';
import { CrmRecordGridSkeleton } from '@/app/weldcrm/skeletons';

export const Route = createFileRoute('/weldcrm/people/')({
  component: PageComponent,
  pendingComponent: CrmRecordGridSkeleton,
});
