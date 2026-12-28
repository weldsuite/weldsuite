import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldvpn/devices/page';
import { VpnDevicesSkeleton } from '@/app/weldvpn/skeletons';

export const Route = createFileRoute('/weldvpn/devices')({
  component: PageComponent,
  pendingComponent: VpnDevicesSkeleton,
});
