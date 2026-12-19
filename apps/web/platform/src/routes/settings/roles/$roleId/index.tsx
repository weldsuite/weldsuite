import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/roles/[roleId]/page';
import { SettingsRoleDetailSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/roles/$roleId/')({
  component: PageComponent,
  pendingComponent: SettingsRoleDetailSkeleton,
});
