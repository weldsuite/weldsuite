import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/leave/page';
import '@/lib/breadcrumbs/types';
import { HrLeaveSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/leave/')({
  staticData: { breadcrumb: { labelKey: 'leave' } },
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: typeof search.tab === 'string' ? search.tab : undefined,
  }),
  component: PageComponent,
  pendingComponent: HrLeaveSkeleton,
});
