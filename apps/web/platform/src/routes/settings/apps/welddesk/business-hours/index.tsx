import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/business-hours/page';
import { DeskSettingsFormSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/business-hours/')({
  component: PageComponent,
  pendingComponent: DeskSettingsFormSkeleton,
});
