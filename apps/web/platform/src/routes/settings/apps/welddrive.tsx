import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/welddrive/page';
import { AppSettingsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/welddrive')({
  component: PageComponent,
  pendingComponent: AppSettingsSkeleton,
});
