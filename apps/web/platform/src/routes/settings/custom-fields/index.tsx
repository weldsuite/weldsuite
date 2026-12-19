import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/custom-fields/page';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/custom-fields/')({
  component: PageComponent,
  pendingComponent: SettingsListPageSkeleton,
});
