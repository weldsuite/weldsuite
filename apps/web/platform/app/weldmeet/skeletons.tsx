import {
  ScreenSkeleton,
  SkeletonText,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldMeet's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The new meeting page (`/weldmeet`, `/weldmeet/new`): the centred hero, then the action row. */
export function MeetNewMeetingSkeleton() {
  return (
    <ScreenSkeleton className="items-center justify-center gap-8 px-6">
      <div className="flex w-full max-w-2xl flex-col items-center gap-3">
        <Skeleton className="h-9 w-72 max-w-full md:h-12 md:w-[28rem]" />
        <Skeleton className="h-9 w-56 max-w-full md:h-12 md:w-80" />
        <Skeleton className="mt-1 h-4 w-80 max-w-full" />
      </div>
      <div className="flex w-full max-w-md flex-col items-stretch gap-3 sm:w-auto sm:max-w-none sm:flex-row sm:items-center">
        <Skeleton className="h-10 w-full rounded-lg sm:w-40" />
        <Skeleton className="h-10 w-full rounded-lg sm:w-64" />
      </div>
    </ScreenSkeleton>
  );
}

/** Upcoming meetings (`/weldmeet/upcoming`) and meeting history (`/weldmeet/history`): the meeting list. */
export function MeetMeetingListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} create={false} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/**
 * A recorded meeting or call (`/weldmeet/$meetingId`, and a WeldCall call):
 * the title bar with back and actions, the media player, then the tabs with
 * the transcript lines.
 */
export function MeetingIntelligenceSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-3 border-b px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="size-5" />
          <Skeleton className="h-5 w-48" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="size-8" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 lg:flex-row">
        <Skeleton className="aspect-video w-full shrink-0 rounded-lg lg:w-[55%]" />
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <TabsSkeleton count={3} />
          <div className="space-y-4">
            {['a', 'b', 'c', 'd'].map((id) => (
              <div key={id} className="flex gap-3">
                <Skeleton className="size-8 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-28" />
                  <SkeletonText lines={2} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The meeting room (`/weldmeet/$meetingId/room`): the participant tiles and the call controls. */
export function MeetRoomSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="grid min-h-0 flex-1 gap-2 p-4 md:grid-cols-2">
        <Skeleton className="size-full rounded-lg" />
        <Skeleton className="hidden size-full rounded-lg md:block" />
      </div>
      <div className="flex shrink-0 items-center justify-center gap-4 border-t py-5">
        <Skeleton className="size-12 rounded-full" />
        <Skeleton className="size-12 rounded-full" />
        <Skeleton className="size-12 rounded-full" />
      </div>
    </ScreenSkeleton>
  );
}
