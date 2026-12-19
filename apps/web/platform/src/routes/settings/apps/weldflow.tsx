import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldflow/page';
import { AppSettingsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldflow')({
  component: PageComponent,
  pendingComponent: AppSettingsSkeleton,
});
