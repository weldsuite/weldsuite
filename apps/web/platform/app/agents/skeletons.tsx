import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { ChatSkeleton } from '@/app/agents/components/chat/chat-skeleton';

/*
 * The agents pages' screen skeletons: each is its route's `pendingComponent`
 * and what the page shows until its first data arrives. Route-tree code, so
 * skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** Agents overview (`/agents`): the title, the search field, then a grid of agent cards. */
export function AgentsOverviewSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <Skeleton className="h-7 w-40" />
            <Skeleton className="h-4 w-72 max-w-full" />
          </div>
          <Skeleton className="h-8 w-28" />
        </div>
        <Skeleton className="h-9 w-full max-w-sm rounded-lg" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {['a', 'b', 'c', 'd', 'e', 'f'].map((key) => (
            <div key={key} className="flex items-start gap-3 rounded-xl border p-4">
              <Skeleton className="size-9 shrink-0 rounded-xl" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** One agent (`/agents/$id`): its 53px header bar, then the chat column and its composer. */
export function AgentChatPageSkeleton() {
  return (
    <ScreenSkeleton className="bg-background">
      <div className="flex h-[53px] shrink-0 items-center gap-2 border-b px-4">
        <Skeleton className="size-[26px] rounded-lg" />
        <Skeleton className="h-4 w-40" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className="mx-auto w-full max-w-3xl px-4 sm:px-6">
          <ChatSkeleton />
        </div>
      </div>
      <div className="shrink-0 px-4 pb-4 pt-2 sm:px-6">
        <Skeleton className="mx-auto h-[52px] w-full max-w-3xl rounded-2xl" />
      </div>
    </ScreenSkeleton>
  );
}

/** The chat visuals gallery (`/agents/visuals`): the intro and tab switch, then the visual picker and preview. */
export function AgentVisualsSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="mx-auto w-full max-w-[1600px] space-y-6 px-6 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Skeleton className="h-4 w-96 max-w-full" />
          <Skeleton className="h-9 w-40" />
        </div>
        <div className="grid gap-6 xl:grid-cols-[180px_minmax(0,1fr)]">
          <div className="space-y-2">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
          </div>
          <Skeleton className="h-72 w-full max-w-[720px] rounded-xl" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}
