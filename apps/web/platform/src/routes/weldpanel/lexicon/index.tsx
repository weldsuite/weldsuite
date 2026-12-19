import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/lexicon/page';
import '@/lib/breadcrumbs/types';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/lexicon/')({
  staticData: { breadcrumb: { labelKey: 'lexicon' } },
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
