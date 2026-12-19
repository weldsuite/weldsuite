import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhost/domains/search/page';
import { HostDomainSearchSkeleton } from '@/app/weldhost/skeletons';

export const Route = createFileRoute('/weldhost/domains/search/')({
  component: PageComponent,
  pendingComponent: HostDomainSearchSkeleton,
});
