import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/webhooks/page';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/webhooks/')({
  component: PageComponent,
  pendingComponent: SettingsListPageSkeleton,
});
