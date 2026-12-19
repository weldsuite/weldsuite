import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/notifications/page';
import { SettingsPreferencesSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/notifications/')({
  component: PageComponent,
  pendingComponent: SettingsPreferencesSkeleton,
});
