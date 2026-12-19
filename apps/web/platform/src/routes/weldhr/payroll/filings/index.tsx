import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/payroll/filings/page';
import '@/lib/breadcrumbs/types';
import { HrListSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/payroll/filings/')({
  staticData: { breadcrumb: { labelKey: 'filings' } },
  component: PageComponent,
  pendingComponent: HrListSkeleton,
});
