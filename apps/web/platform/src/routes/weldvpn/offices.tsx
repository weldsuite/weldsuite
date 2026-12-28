import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldvpn/offices/page';
import { VpnOfficesSkeleton } from '@/app/weldvpn/skeletons';

export const Route = createFileRoute('/weldvpn/offices')({
  component: PageComponent,
  pendingComponent: VpnOfficesSkeleton,
});
