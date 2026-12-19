import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhost/page';
import { HostDomainsSkeleton } from '@/app/weldhost/skeletons';

export const Route = createFileRoute('/weldhost/')({
  component: PageComponent,
  pendingComponent: HostDomainsSkeleton,
});
