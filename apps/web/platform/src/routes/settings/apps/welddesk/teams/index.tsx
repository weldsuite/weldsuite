import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/teams/page';
import { DeskSettingsListSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/teams/')({
  component: PageComponent,
  pendingComponent: DeskSettingsListSkeleton,
});
