import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/team/[memberId]/page';
import { SettingsMemberSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/team/$memberId/')({
  component: PageComponent,
  pendingComponent: SettingsMemberSkeleton,
});
