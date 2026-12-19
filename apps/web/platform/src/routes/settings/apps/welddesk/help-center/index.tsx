import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/helpcenter/page';
import { DeskSettingsFormSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/help-center/')({
  component: PageComponent,
  pendingComponent: DeskSettingsFormSkeleton,
});
