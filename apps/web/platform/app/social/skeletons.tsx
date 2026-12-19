import { KpiGridSkeleton, ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldSocial's screen skeletons: each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. Every WeldSocial page is a
 * `p-6` column with a `text-2xl` title row; route-tree code, so skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The title row: a `text-2xl` title and, optionally, a primary button. */
function TitleRow({ action = true }: Readonly<{ action?: boolean }>) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Skeleton className="h-8 w-56 max-w-full" />
      {action && <Skeleton className="h-9 w-28" />}
    </div>
  );
}

/** A post card: a few lines of copy, the platform badges and a date. */
function PostCardSkeleton({ media = false }: Readonly<{ media?: boolean }>) {
  return (
    <div className="flex overflow-hidden rounded-xl border bg-card">
      {media && <Skeleton className="hidden size-28 shrink-0 rounded-none sm:block" />}
      <div className="min-w-0 flex-1 space-y-3 p-4">
        <Skeleton className="h-4 w-full max-w-lg" />
        <Skeleton className="h-4 w-2/3 max-w-sm" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-3.5 w-32" />
        </div>
      </div>
    </div>
  );
}

/** Social dashboard (`/social`, `/social/dashboard`): the stat tiles, then the recent posts. */
export function SocialDashboardSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-6">
      <TitleRow action={false} />
      <KpiGridSkeleton className="grid-cols-2 md:grid-cols-4" />
      <SectionCardSkeleton description action>
        <div className="space-y-3">
          <PostCardSkeleton />
          <PostCardSkeleton />
          <PostCardSkeleton />
        </div>
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Social analytics (`/social/analytics`): five metric tiles, then the per-platform and post tables. */
export function SocialAnalyticsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-6">
      <TitleRow action={false} />
      <KpiGridSkeleton count={5} className="grid-cols-2 md:grid-cols-5 lg:grid-cols-5" />
      <SectionCardSkeleton>
        <div className="space-y-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </SectionCardSkeleton>
      <SectionCardSkeleton>
        <div className="space-y-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Connected accounts (`/social/accounts`): the title, then a two-column grid of account cards. */
export function SocialAccountsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-4 p-6">
      <TitleRow action={false} />
      <div className="grid gap-4 md:grid-cols-2">
        {['a', 'b', 'c', 'd'].map((key) => (
          <div key={key} className="space-y-3 rounded-xl border bg-card p-4">
            <div className="flex items-center gap-2">
              <Skeleton className="size-5 rounded" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-8 w-24" />
            </div>
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Pending approvals (`/social/approvals`): the title, then approval cards with a post preview and buttons. */
export function SocialApprovalsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-4 p-6">
      <TitleRow action={false} />
      {['a', 'b', 'c'].map((key) => (
        <div key={key} className="space-y-3 rounded-xl border bg-card p-4">
          <div className="space-y-2 rounded bg-muted p-3">
            <Skeleton className="h-4 w-full max-w-md" />
            <Skeleton className="h-3.5 w-40" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-3.5 w-48" />
            <div className="flex gap-2">
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-8 w-20" />
            </div>
          </div>
        </div>
      ))}
    </ScreenSkeleton>
  );
}

/** The month grid of the content calendar: the weekday row, then five weeks of day cells. */
export function SocialCalendarGridSkeleton() {
  const days = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'];
  return (
    <ScreenSkeleton className="space-y-0">
      <div className="grid grid-cols-7 gap-px">
        {days.map((key) => (
          <Skeleton key={key} className="mx-auto my-2 h-3.5 w-8" />
        ))}
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border">
        {['w1', 'w2', 'w3', 'w4', 'w5'].flatMap((week, w) =>
          days.map((day, i) => (
            <div key={`${week}-${day}`} className="min-h-[80px] space-y-1.5 bg-background p-1.5">
              <Skeleton className="h-3.5 w-5" />
              {(i + w) % 3 === 0 && <Skeleton className="h-4 w-full" />}
            </div>
          )),
        )}
      </div>
    </ScreenSkeleton>
  );
}

/** Content calendar (`/social/calendar`): the title with month controls, then the month grid. */
export function SocialCalendarSkeleton() {
  return (
    <ScreenSkeleton className="space-y-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-8 w-56 max-w-full" />
        <div className="flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="h-5 w-32" />
          <Skeleton className="size-8" />
          <Skeleton className="h-8 w-24" />
        </div>
      </div>
      <SocialCalendarGridSkeleton />
    </ScreenSkeleton>
  );
}

/** Campaigns (`/social/campaigns`): the title with "New campaign", then campaign cards. */
export function SocialCampaignsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-4 p-6">
      <TitleRow />
      <div className="space-y-3">
        {['a', 'b', 'c', 'd'].map((key) => (
          <div key={key} className="flex items-center justify-between gap-4 rounded-xl border bg-card p-4">
            <div className="min-w-0 space-y-2">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3.5 w-72 max-w-full" />
            </div>
            <div className="flex gap-1">
              <Skeleton className="size-8" />
              <Skeleton className="size-8" />
            </div>
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Drafts (`/social/drafts`): the title with "New post", then draft cards with a media thumbnail. */
export function SocialDraftsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-4 p-6">
      <TitleRow />
      <div className="space-y-3">
        <PostCardSkeleton media />
        <PostCardSkeleton media />
        <PostCardSkeleton media />
        <PostCardSkeleton media />
      </div>
    </ScreenSkeleton>
  );
}

/** Queue (`/social/queue`): the title with "New post", then scheduled posts grouped under date headings. */
export function SocialQueueSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-6">
      <TitleRow />
      {['a', 'b'].map((key) => (
        <div key={key} className="space-y-3">
          <Skeleton className="h-4 w-32" />
          <PostCardSkeleton />
          <PostCardSkeleton />
        </div>
      ))}
    </ScreenSkeleton>
  );
}
