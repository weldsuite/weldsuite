import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/ticket-types/page';
import { DeskSettingsListSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/ticket-types/')({
  component: PageComponent,
  pendingComponent: DeskSettingsListSkeleton,
});
