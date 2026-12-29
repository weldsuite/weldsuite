import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldvpn/devices/page';

export const Route = createFileRoute('/preview/weldvpn/devices')({
  component: PageComponent,
});
