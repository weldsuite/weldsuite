import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/actions/page';
import { ConnectActionsSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/actions/')({
  component: PageComponent,
  pendingComponent: ConnectActionsSkeleton,
});
