import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/variables/page';
import { ConnectListSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/variables/')({
  component: PageComponent,
  pendingComponent: ConnectListSkeleton,
});
