import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/payment-runs/page';
import { PaymentRunsListSkeleton } from '@/app/weldbooks/payment-runs/skeletons';

export const Route = createFileRoute('/weldbooks/payment-runs/')({
  component: PageComponent,
  pendingComponent: PaymentRunsListSkeleton,
});
