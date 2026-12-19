import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/activity/page';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/activity/')({
  component: PageComponent,
  pendingComponent: SettingsListPageSkeleton,
});
