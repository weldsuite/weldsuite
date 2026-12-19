import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/privacy/page';
import { SettingsPreferencesSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/privacy/')({
  component: PageComponent,
  pendingComponent: SettingsPreferencesSkeleton,
});
