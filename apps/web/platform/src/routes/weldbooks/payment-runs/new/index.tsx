import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/payment-runs/new/page';
import { PaymentRunWizardSkeleton } from '@/app/weldbooks/payment-runs/skeletons';

export const Route = createFileRoute('/weldbooks/payment-runs/new/')({
  component: PageComponent,
  pendingComponent: PaymentRunWizardSkeleton,
});
