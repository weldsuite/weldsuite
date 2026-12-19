import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/companies/lists/[id]/page';
import { CrmRecordGridSkeleton } from '@/app/weldcrm/skeletons';

export const Route = createFileRoute('/weldcrm/companies/lists/$id/')({
  component: PageComponent,
  pendingComponent: CrmRecordGridSkeleton,
});
