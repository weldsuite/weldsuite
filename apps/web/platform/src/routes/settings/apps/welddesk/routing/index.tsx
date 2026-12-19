import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/routing/page';
import { DeskSettingsListSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/routing/')({
  component: PageComponent,
  pendingComponent: DeskSettingsListSkeleton,
});
