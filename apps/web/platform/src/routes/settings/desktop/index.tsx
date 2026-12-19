import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/desktop/page';
import { SettingsPreferencesSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/desktop/')({
  component: PageComponent,
  pendingComponent: SettingsPreferencesSkeleton,
});
