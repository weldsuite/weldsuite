import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/cohorts/page';
import '@/lib/breadcrumbs/types';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/cohorts/')({
  staticData: { breadcrumb: { labelKey: 'cohorts' } },
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
