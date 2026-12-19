import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/companies/lists/page';
import { CrmCompanyListsSkeleton } from '@/app/weldcrm/skeletons';

export const Route = createFileRoute('/weldcrm/companies/lists/')({
  component: PageComponent,
  pendingComponent: CrmCompanyListsSkeleton,
});
