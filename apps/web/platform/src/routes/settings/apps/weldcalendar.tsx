import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldcalendar/page';
import { AppSettingsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldcalendar')({
  component: PageComponent,
  pendingComponent: AppSettingsSkeleton,
});
