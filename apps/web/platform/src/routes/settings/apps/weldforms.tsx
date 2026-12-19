import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldforms/page';
import { AppSettingsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldforms')({
  component: PageComponent,
  pendingComponent: AppSettingsSkeleton,
});
