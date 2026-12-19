import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldcrm/page';
import { SettingsCrmSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldcrm')({
  component: PageComponent,
  pendingComponent: SettingsCrmSkeleton,
});
