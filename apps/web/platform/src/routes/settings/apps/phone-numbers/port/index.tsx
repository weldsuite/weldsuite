import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/phone-numbers/port/page';
import { PortNumberSkeleton } from '@/app/settings/apps/phone-numbers/skeletons';

export const Route = createFileRoute('/settings/apps/phone-numbers/port/')({
  component: PageComponent,
  pendingComponent: PortNumberSkeleton,
});
