import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldstash/page';
import { AppSettingsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldstash')({
  component: PageComponent,
  pendingComponent: AppSettingsSkeleton,
});
