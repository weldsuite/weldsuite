import { ScreenSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { EntityGridSkeleton } from '@/components/entity-grid/components/grid-skeleton';
import { MeetingIntelligenceSkeleton, MeetNewMeetingSkeleton } from '@/app/weldmeet/skeletons';

/*
 * WeldCall's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The dialer home (`/weldcall`, `/weldcall/new`): the centred hero, then the new call and number row. */
export function CallNewCallSkeleton() {
  return <MeetNewMeetingSkeleton />;
}

/** Call history (`/weldcall/history`): the call list. */
export function CallHistorySkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} create={false} />
      <TableSkeleton columns={5} />
    </ScreenSkeleton>
  );
}

/** People (`/weldcall/people`): the people grid. */
export function CallPeopleSkeleton() {
  return <EntityGridSkeleton />;
}

/** A call (`/weldcall/$callId`): the title bar, the recording and the transcript tabs. */
export function CallDetailSkeleton() {
  return <MeetingIntelligenceSkeleton />;
}
