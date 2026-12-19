import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/plans/page';
import { SettingsPlansSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/plans/')({
  component: PageComponent,
  pendingComponent: SettingsPlansSkeleton,
});
