import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldslides/page';
import { AppSettingsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldslides')({
  component: PageComponent,
  pendingComponent: AppSettingsSkeleton,
});
