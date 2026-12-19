import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/service-catalogue/page';
import { DeskSettingsListSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/service-catalogue/')({
  component: PageComponent,
  pendingComponent: DeskSettingsListSkeleton,
});
