import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldvpn/page';

export const Route = createFileRoute('/preview/weldvpn/')({
  component: PageComponent,
});
