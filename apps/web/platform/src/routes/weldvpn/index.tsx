import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldvpn/page';
import { MyVpnSkeleton } from '@/app/weldvpn/skeletons';

export const Route = createFileRoute('/weldvpn/')({
  component: PageComponent,
  pendingComponent: MyVpnSkeleton,
});
