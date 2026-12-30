import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldknow/page';
import { AppSettingsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldknow')({
  component: PageComponent,
  pendingComponent: AppSettingsSkeleton,
});
