import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcall/[callId]/page';
import { CallDetailSkeleton } from '@/app/weldcall/skeletons';

export const Route = createFileRoute('/weldcall/$callId/')({
  component: PageComponent,
  pendingComponent: CallDetailSkeleton,
});
