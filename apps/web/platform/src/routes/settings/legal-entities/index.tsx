import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/legal-entities/page';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/legal-entities/')({
  component: PageComponent,
  pendingComponent: SettingsListPageSkeleton,
});
