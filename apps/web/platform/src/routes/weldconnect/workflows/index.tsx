import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/workflows/page';
import { ConnectListSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/workflows/')({
  component: PageComponent,
  pendingComponent: ConnectListSkeleton,
});
