import {
  CalendarSkeleton,
  FormSkeleton,
  ScreenSkeleton,
  SkeletonText,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldCalendar's screen skeletons: each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The calendar's toolbar: filter, period arrows and title on the left; Today, search, view select and New event on the right. */
function CalendarToolbarSkeleton() {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2.5">
      <div className="flex items-center gap-1 md:gap-2">
        <Skeleton className="hidden h-8 w-20 md:block" />
        <Skeleton className="hidden size-8 md:block" />
        <Skeleton className="hidden size-8 md:block" />
        <Skeleton className="h-6 w-36" />
      </div>
      <div className="flex items-center gap-1 md:gap-2">
        <Skeleton className="size-8" />
        <Skeleton className="h-8 w-[110px] md:w-[130px]" />
        <Skeleton className="h-8 w-8 md:w-28" />
      </div>
    </div>
  );
}

/** The calendar (`/weldcalendar`): its toolbar, then the month grid. */
export function CalendarMonthSkeleton() {
  return (
    <ScreenSkeleton>
      <CalendarToolbarSkeleton />
      <CalendarSkeleton view="month" />
    </ScreenSkeleton>
  );
}

/** Booking pages (`/weldcalendar/scheduling`): the title bar with its New button, then the booking page rows. */
export function CalendarBookingPagesSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex shrink-0 items-center justify-between border-b px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Skeleton className="size-5" />
          <Skeleton className="h-5 w-32" />
        </div>
        <Skeleton className="h-8 w-40" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden p-6">
        <div className="grid max-w-2xl gap-3">
          {['a', 'b', 'c', 'd'].map((id) => (
            <div key={id} className="flex items-center gap-3 rounded-lg border p-4">
              <Skeleton className="size-5 shrink-0" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-16" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The booking page editor (new, and edit): the week calendar beside the 480px settings column. */
export function CalendarBookingEditorSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="hidden h-[53px] shrink-0 items-center justify-between gap-2 border-b px-4 @min-[860px]:flex">
        <div className="flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="h-8 w-16" />
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
          <Skeleton className="h-6 w-40" />
        </div>
        <Skeleton className="h-8 w-[130px]" />
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="hidden min-w-0 flex-1 @min-[860px]:flex">
          <CalendarSkeleton view="week" />
        </div>
        <div className="w-full min-w-0 space-y-5 p-5 @min-[860px]:w-[480px] @min-[860px]:shrink-0 @min-[860px]:border-l">
          <Skeleton className="h-9 w-full" />
          <FormSkeleton fields={4} actions={false} />
        </div>
      </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A booking page (`/weldcalendar/scheduling/$id`): the title bar with back, the booker preview and the settings column. */
export function CalendarBookingPreviewSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2.5">
        <Skeleton className="size-8" />
        <Skeleton className="h-6 w-48" />
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className="hidden min-w-0 flex-1 items-center justify-center overflow-hidden bg-muted/20 p-8 @min-[860px]:flex">
        <div className="flex min-h-[535px] w-full max-w-4xl overflow-hidden rounded-2xl border bg-background">
          <div className="hidden w-[280px] shrink-0 flex-col border-r md:flex">
            <Skeleton className="h-[90px] w-full rounded-none" />
            <div className="space-y-3 px-6 pt-8">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-6 w-40" />
              <SkeletonText lines={2} />
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-4 p-6">
            <Skeleton className="h-6 w-32" />
            <CalendarSkeleton view="month" className="rounded-lg border" />
          </div>
        </div>
      </div>
      <div className="w-full min-w-0 p-5 @min-[860px]:w-[480px] @min-[860px]:shrink-0 @min-[860px]:border-l">
        <FormSkeleton fields={4} actions={false} />
      </div>
      </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A booking page's calendar view (`/weldcalendar/scheduling/$id/view`): the title bar, then the week with its bookings. */
export function CalendarBookingViewSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="h-6 w-40" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-8 w-24" />
        </div>
      </div>
      <CalendarSkeleton view="week" />
    </ScreenSkeleton>
  );
}
