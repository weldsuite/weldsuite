import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/team/page';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/team/')({
  component: PageComponent,
  pendingComponent: SettingsListPageSkeleton,
});
