import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcall/new/page';
import '@/lib/breadcrumbs/types';
import { CallNewCallSkeleton } from '@/app/weldcall/skeletons';

export const Route = createFileRoute('/weldcall/new/')({
  component: PageComponent,
  pendingComponent: CallNewCallSkeleton,
});
