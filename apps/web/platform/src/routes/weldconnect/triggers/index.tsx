import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/triggers/page';
import { ConnectTriggersSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/triggers/')({
  component: PageComponent,
  pendingComponent: ConnectTriggersSkeleton,
});
