import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcall/people/page';
import '@/lib/breadcrumbs/types';
import { CallPeopleSkeleton } from '@/app/weldcall/skeletons';

export const Route = createFileRoute('/weldcall/people/')({
  component: PageComponent,
  pendingComponent: CallPeopleSkeleton,
});
