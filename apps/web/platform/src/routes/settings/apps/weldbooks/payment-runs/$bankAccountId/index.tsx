import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldbooks/payment-runs/bank-account-page';
import { PaymentRunSettingsSkeleton } from '@/app/settings/apps/weldbooks/skeletons';

export const Route = createFileRoute('/settings/apps/weldbooks/payment-runs/$bankAccountId/')({
  component: PageComponent,
  pendingComponent: PaymentRunSettingsSkeleton,
});
