import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/appearance/page';
import { SettingsAppearanceSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/appearance/')({
  component: PageComponent,
  pendingComponent: SettingsAppearanceSkeleton,
});
