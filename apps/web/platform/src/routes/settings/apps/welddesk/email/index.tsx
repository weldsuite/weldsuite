import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/email/page';
import { DeskSettingsFormSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/email/')({
  component: PageComponent,
  pendingComponent: DeskSettingsFormSkeleton,
});
