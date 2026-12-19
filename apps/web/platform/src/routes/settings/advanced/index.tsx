import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/advanced/page';
import { SettingsPreferencesSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/advanced/')({
  component: PageComponent,
  pendingComponent: SettingsPreferencesSkeleton,
});
