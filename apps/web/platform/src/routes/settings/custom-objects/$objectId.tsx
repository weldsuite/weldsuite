import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/custom-objects/detail-page';
import { SettingsCustomObjectDetailSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/custom-objects/$objectId')({
  component: PageComponent,
  pendingComponent: SettingsCustomObjectDetailSkeleton,
});
