import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/welddesk/bi-connector/page';
import { DeskSettingsFormSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/bi-connector/')({
  component: PageComponent,
  pendingComponent: DeskSettingsFormSkeleton,
});
