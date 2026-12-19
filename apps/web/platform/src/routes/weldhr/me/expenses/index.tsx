import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/me/expenses/page';
import '@/lib/breadcrumbs/types';
import { HrMeExpensesSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/me/expenses/')({
  staticData: { breadcrumb: { labelKey: 'expenses' } },
  component: PageComponent,
  pendingComponent: HrMeExpensesSkeleton,
});
