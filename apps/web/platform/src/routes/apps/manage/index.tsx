import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldapps/manage/page';
import { WeldAppsManageSkeleton } from '@/app/weldapps/skeletons';

export const Route = createFileRoute('/apps/manage/')({
  component: PageComponent,
  pendingComponent: WeldAppsManageSkeleton,
});
