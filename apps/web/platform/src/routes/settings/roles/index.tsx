import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/roles/page';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/roles/')({
  component: PageComponent,
  pendingComponent: SettingsListPageSkeleton,
});
