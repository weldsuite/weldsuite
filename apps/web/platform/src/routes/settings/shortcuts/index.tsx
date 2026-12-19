import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/shortcuts/page';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/shortcuts/')({
  component: PageComponent,
  pendingComponent: SettingsListPageSkeleton,
});
