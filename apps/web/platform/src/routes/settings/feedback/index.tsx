import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/feedback/page';
import { SettingsPreferencesSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/feedback/')({
  component: PageComponent,
  pendingComponent: SettingsPreferencesSkeleton,
});
