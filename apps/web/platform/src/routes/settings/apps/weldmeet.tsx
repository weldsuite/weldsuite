import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldmeet/page';
import { AppSettingsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldmeet')({
  component: PageComponent,
  pendingComponent: AppSettingsSkeleton,
});
