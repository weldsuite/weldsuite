import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/assignment/page';
import { DeskSettingsListSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/assignment/')({
  component: PageComponent,
  pendingComponent: DeskSettingsListSkeleton,
});
