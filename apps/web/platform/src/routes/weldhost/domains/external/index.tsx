import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhost/domains/external/page';
import { HostExternalDomainSkeleton } from '@/app/weldhost/skeletons';

export const Route = createFileRoute('/weldhost/domains/external/')({
  component: PageComponent,
  pendingComponent: HostExternalDomainSkeleton,
});
