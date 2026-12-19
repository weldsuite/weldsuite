import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcall/history/page';
import '@/lib/breadcrumbs/types';
import { CallHistorySkeleton } from '@/app/weldcall/skeletons';

export const Route = createFileRoute('/weldcall/history/')({
  component: PageComponent,
  pendingComponent: CallHistorySkeleton,
});
