import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/sso/page';
import { SettingsSsoSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/sso/')({
  component: PageComponent,
  pendingComponent: SettingsSsoSkeleton,
});
