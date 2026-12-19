import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldsuite/page';
import { AppSettingsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldsuite/')({
  component: PageComponent,
  pendingComponent: AppSettingsSkeleton,
});
