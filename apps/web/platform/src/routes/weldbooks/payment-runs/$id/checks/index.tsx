import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/payment-runs/[id]/checks/page';
import { PaymentRunChecksSkeleton } from '@/app/weldbooks/payment-runs/skeletons';

export const Route = createFileRoute('/weldbooks/payment-runs/$id/checks/')({
  component: PageComponent,
  pendingComponent: PaymentRunChecksSkeleton,
});
