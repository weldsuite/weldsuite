import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/object-templates/page';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/object-templates/')({
  component: PageComponent,
  pendingComponent: SettingsListPageSkeleton,
});
