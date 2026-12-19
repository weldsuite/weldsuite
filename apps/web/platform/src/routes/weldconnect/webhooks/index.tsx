import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/webhooks/page';
import { ConnectListSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/webhooks/')({
  component: PageComponent,
  pendingComponent: ConnectListSkeleton,
});
