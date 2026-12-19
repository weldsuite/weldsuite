import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/purchases/pay/page';
import { WeldbooksColumnPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/purchases/pay/')({
  component: PageComponent,
  pendingComponent: WeldbooksColumnPageSkeleton,
});
