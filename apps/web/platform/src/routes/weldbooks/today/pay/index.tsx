import { createFileRoute } from '@tanstack/react-router';
import '@/lib/breadcrumbs/types';
import PageComponent from '@/app/weldbooks/today/pay/page';
import { WeldbooksColumnPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/today/pay/')({
  staticData: { breadcrumb: { labelKey: 'booksPayWeek' } },
  component: PageComponent,
  pendingComponent: WeldbooksColumnPageSkeleton,
});
