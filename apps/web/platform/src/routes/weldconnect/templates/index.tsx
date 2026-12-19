import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/templates/page';
import { ConnectListSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/templates/')({
  component: PageComponent,
  pendingComponent: ConnectListSkeleton,
});
