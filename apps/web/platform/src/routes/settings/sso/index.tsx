import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/sso/page';
import { SettingsStepsSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/sso/')({
  component: PageComponent,
  pendingComponent: SettingsStepsSkeleton,
});
