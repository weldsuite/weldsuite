import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/payment-runs/positive-pay/page';
import { PaymentRunsPositivePaySkeleton } from '@/app/weldbooks/payment-runs/skeletons';

export const Route = createFileRoute('/weldbooks/payment-runs/positive-pay/')({
  component: PageComponent,
  pendingComponent: PaymentRunsPositivePaySkeleton,
});
