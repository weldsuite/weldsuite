import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhost/domains/page';
import { HostDomainsSkeleton } from '@/app/weldhost/skeletons';

export const Route = createFileRoute('/weldhost/domains/')({
  component: PageComponent,
  pendingComponent: HostDomainsSkeleton,
});
