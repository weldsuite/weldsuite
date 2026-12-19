import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/phone-numbers/port/status-page';
import { PortStatusSkeleton } from '@/app/settings/apps/phone-numbers/skeletons';

export const Route = createFileRoute('/settings/apps/phone-numbers/port/$id/')({
  component: PageComponent,
  pendingComponent: PortStatusSkeleton,
});
