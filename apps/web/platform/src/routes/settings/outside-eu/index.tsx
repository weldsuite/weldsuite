import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/outside-eu/page';
import { SettingsStepsSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/outside-eu/')({
  component: PageComponent,
  pendingComponent: SettingsStepsSkeleton,
});
