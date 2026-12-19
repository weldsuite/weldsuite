import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/companies/page';
import { CrmRecordGridSkeleton } from '@/app/weldcrm/skeletons';

export const Route = createFileRoute('/weldcrm/companies/')({
  component: PageComponent,
  pendingComponent: CrmRecordGridSkeleton,
});
