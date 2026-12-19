import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/welddesk/asset-register/page';
import { DeskSettingsFormSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/asset-register/')({
  component: PageComponent,
  pendingComponent: DeskSettingsFormSkeleton,
});
