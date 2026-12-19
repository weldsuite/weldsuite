import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/export/page';
import { SettingsPreferencesSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/export/')({
  component: PageComponent,
  pendingComponent: SettingsPreferencesSkeleton,
});
