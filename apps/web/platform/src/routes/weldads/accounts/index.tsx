import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldads/accounts/page';
import { AdsAccountsSkeleton } from '@/app/weldads/skeletons';

export const Route = createFileRoute('/weldads/accounts/')({
  staticData: { breadcrumb: { labelKey: 'adAccounts' } },
  component: PageComponent,
  pendingComponent: AdsAccountsSkeleton,
});
