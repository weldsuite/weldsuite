import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/deposits/new/page';
import { WeldbooksDepositFormSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/deposits/new/')({
  component: PageComponent,
  pendingComponent: WeldbooksDepositFormSkeleton,
});
