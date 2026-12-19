import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/banking/feeds/callback-page';
import { BankFeedsSkeleton } from '@/app/weldbooks/banking/skeletons';

export const Route = createFileRoute('/weldbooks/banking/feeds/callback/')({
  component: PageComponent,
  pendingComponent: BankFeedsSkeleton,
});
