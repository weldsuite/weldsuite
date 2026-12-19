import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/passwords/vaults/page';
import '@/lib/breadcrumbs/types';
import { PassListSkeleton } from '@/app/weldpass/skeletons';

export const Route = createFileRoute('/weldpass/vaults/')({
  staticData: { breadcrumb: { labelKey: 'vaults' } },
  component: PageComponent,
  pendingComponent: PassListSkeleton,
});
