import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/api-keys/page';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/api-keys/')({
  component: PageComponent,
  pendingComponent: SettingsListPageSkeleton,
});
