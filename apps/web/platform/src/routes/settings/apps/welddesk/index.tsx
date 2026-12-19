import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/welddesk/page';
import { DeskSettingsHubSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/')({
  component: PageComponent,
  pendingComponent: DeskSettingsHubSkeleton,
});
