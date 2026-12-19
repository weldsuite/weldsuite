import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhost/domains/[id]/page';
import { HostDomainSkeleton } from '@/app/weldhost/skeletons';

export const Route = createFileRoute('/weldhost/domains/$id/')({
  component: PageComponent,
  pendingComponent: HostDomainSkeleton,
});
