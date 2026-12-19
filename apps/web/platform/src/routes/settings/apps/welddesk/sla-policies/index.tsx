import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/sla-policies/page';
import { DeskSettingsListSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/sla-policies/')({
  component: PageComponent,
  pendingComponent: DeskSettingsListSkeleton,
});
