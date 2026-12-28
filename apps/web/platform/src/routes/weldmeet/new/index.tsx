import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmeet/new/page';
import { MeetNewMeetingSkeleton } from '@/app/weldmeet/skeletons';

export const Route = createFileRoute('/weldmeet/new/')({
  // `from`: id of a meeting to schedule again (pre-fills the schedule card).
  // `schedule`: open that card right away, empty.
  validateSearch: (search: Record<string, unknown>): { from?: string; schedule?: true } => ({
    schedule: search.schedule === true || undefined,
    from: typeof search.from === 'string' && search.from ? search.from : undefined,
  }),
  component: PageComponent,
  pendingComponent: MeetNewMeetingSkeleton,
});
