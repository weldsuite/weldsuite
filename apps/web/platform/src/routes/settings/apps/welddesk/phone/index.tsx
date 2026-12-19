import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/phone/page';
import { DeskSettingsFormSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/phone/')({
  component: PageComponent,
  pendingComponent: DeskSettingsFormSkeleton,
});
