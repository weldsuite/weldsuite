import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/payment-runs/check-register/page';
import { PaymentRunsCheckRegisterSkeleton } from '@/app/weldbooks/payment-runs/skeletons';

export const Route = createFileRoute('/weldbooks/payment-runs/check-register/')({
  component: PageComponent,
  pendingComponent: PaymentRunsCheckRegisterSkeleton,
});
