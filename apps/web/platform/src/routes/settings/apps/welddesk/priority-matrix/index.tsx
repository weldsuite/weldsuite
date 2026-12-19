import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/priority-matrix/page';
import { DeskSettingsFormSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/priority-matrix/')({
  component: PageComponent,
  pendingComponent: DeskSettingsFormSkeleton,
});
