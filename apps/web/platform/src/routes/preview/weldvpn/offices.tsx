import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldvpn/offices/page';

export const Route = createFileRoute('/preview/weldvpn/offices')({
  component: PageComponent,
});
