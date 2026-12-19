import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/banking/feeds/page';
import { BankFeedsSkeleton } from '@/app/weldbooks/banking/skeletons';

export const Route = createFileRoute('/weldbooks/banking/feeds/')({
  component: PageComponent,
  pendingComponent: BankFeedsSkeleton,
});
