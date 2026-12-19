import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhost/domains/register/page';
import { HostDomainRegisterSkeleton } from '@/app/weldhost/skeletons';

export const Route = createFileRoute('/weldhost/domains/register/')({
  component: PageComponent,
  pendingComponent: HostDomainRegisterSkeleton,
});
