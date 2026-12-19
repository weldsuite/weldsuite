import { useMatches } from '@tanstack/react-router';
import {
  AppHeaderSkeleton,
  CardGridSkeleton,
  DashboardPageSkeleton,
  KpiGridSkeleton,
  ListSkeleton,
  PageHeaderSkeleton,
  ScreenSkeleton,
  SkeletonText,
  SplitViewSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { MatchedScreenSkeleton, RoutePendingSkeleton } from '@/components/route-pending-skeleton';

/*
 * WeldMail's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The 420px conversation column: the list toolbar and conversation rows. */
function MailListColumnSkeleton() {
  return (
    <>
      <ToolbarSkeleton filters={1} actions={1} create={false} search={false} />
      <ListSkeleton rows={9} lines={3} />
    </>
  );
}

/** The detail pane of a mailbox with nothing selected (`EmptyDetailState`), desktop only. */
function MailEmptyDetailSkeleton() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3">
      <Skeleton className="h-[120px] w-[120px] rounded-2xl" />
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-3 w-64" />
    </div>
  );
}

/** A mailbox with nothing opened: the conversation list beside the empty detail pane. */
export function MailInboxSkeleton() {
  return (
    <ScreenSkeleton className="bg-white dark:bg-background">
      <SplitViewSkeleton list={<MailListColumnSkeleton />} detail={<MailEmptyDetailSkeleton />} />
    </ScreenSkeleton>
  );
}

/**
 * The mailbox chrome (`/weldmail/$accountId/$labelSlug` and the unified twin):
 * the conversation list, with the opened screen's skeleton in the detail pane.
 */
export function MailMailboxSkeleton() {
  return (
    <ScreenSkeleton className="bg-white dark:bg-background">
      <SplitViewSkeleton list={<MailListColumnSkeleton />} detail={<MatchedScreenSkeleton />} />
    </ScreenSkeleton>
  );
}

/** The mailbox with nothing selected, inside the mailbox chrome: the empty detail pane only. */
export function MailEmptyPaneSkeleton() {
  return (
    <ScreenSkeleton className="hidden md:flex">
      <MailEmptyDetailSkeleton />
    </ScreenSkeleton>
  );
}

/** An opened message (`…/$labelSlug/$messageId`): action bar, subject, sender row and body. */
export function MailMessageSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-3 border-b px-3 md:px-4">
        <div className="flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
        </div>
        <Skeleton className="h-8 w-24" />
      </div>
      <div className="space-y-5 px-3 pt-5 md:px-4">
        <Skeleton className="h-7 w-2/3" />
        <div className="flex items-center gap-3">
          <Skeleton className="size-9 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-56 max-w-full" />
          </div>
          <Skeleton className="h-3 w-16" />
        </div>
        <SkeletonText lines={6} />
        <SkeletonText lines={3} />
      </div>
    </ScreenSkeleton>
  );
}

/** The compose surface (`…/compose`): header, recipient and subject rows, the editor, the send toolbar. */
export function MailComposeSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-2 border-b px-3 md:px-4">
        <Skeleton className="h-5 w-28" />
        <div className="flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
        </div>
      </div>
      <div className="shrink-0 divide-y border-b">
        <div className="flex items-center gap-3 px-3 py-2.5 md:px-4">
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-4 w-48" />
        </div>
        <div className="flex items-center gap-3 px-3 py-2.5 md:px-4">
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <div className="flex items-center gap-3 px-3 py-2.5 md:px-4">
          <Skeleton className="h-4 w-14" />
          <Skeleton className="h-4 w-56 max-w-full" />
        </div>
      </div>
      <div className="min-h-0 flex-1 px-3 py-4 md:px-4">
        <SkeletonText lines={5} />
      </div>
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-2 border-t px-3 md:px-4">
        <Skeleton className="h-8 w-24" />
        <div className="flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A compose redirect on the module root (`/weldmail/inbox/compose`): the mailbox with the compose surface. */
export function MailInboxComposeSkeleton() {
  return (
    <ScreenSkeleton className="bg-white dark:bg-background">
      <SplitViewSkeleton list={<MailListColumnSkeleton />} detail={<MailComposeSkeleton />} />
    </ScreenSkeleton>
  );
}

/**
 * The module's own pending UI and loading gate. A mailbox screen needs the
 * conversation list around its detail pane (a leaf's skeleton covers only the
 * pane), so under a mailbox route it draws the mailbox below the module header;
 * every other mail screen gets the default: header plus the opened screen's own
 * skeleton.
 */
export function MailModuleSkeleton() {
  const matches = useMatches();
  const inMailbox = matches.some(
    (match) =>
      match.routeId.startsWith('/weldmail/$accountId/$labelSlug') || match.routeId.startsWith('/weldmail/unified/$labelSlug'),
  );
  if (!inMailbox) return <RoutePendingSkeleton />;
  return (
    <ScreenSkeleton>
      <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />
      <MailMailboxSkeleton />
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldmail/analytics`): the title row with the range picker, then the overview's tiles, charts and breakdowns. */
export function MailAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Subscriptions (`/weldmail/subscriptions`): the sender list. */
export function MailSubscriptionsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** Scheduled mail (`/weldmail/scheduled`): title, two summary tiles and the cards. */
export function MailScheduledSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-6xl space-y-6 p-6">
      <PageHeaderSkeleton actions={0} />
      <KpiGridSkeleton count={2} className="md:grid-cols-2" />
      <CardGridSkeleton count={3} icon={false} lines={2} className="sm:grid-cols-1 md:grid-cols-1" />
    </ScreenSkeleton>
  );
}

/** Search (`/weldmail/search`): title, the search box with its filter pills, then results. */
export function MailSearchSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-6xl p-6">
      <Skeleton className="mb-4 h-8 w-40" />
      <Skeleton className="mb-4 h-9 w-full" />
      <div className="mb-6 flex gap-2">
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-8 w-24" />
      </div>
      <Skeleton className="h-24 w-full" />
    </ScreenSkeleton>
  );
}

/** AI summary (`/weldmail/ai/summary`): title row with its button, then the summary cards. */
export function MailAiSummarySkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-4xl space-y-6 p-6">
      <PageHeaderSkeleton />
      <CardGridSkeleton count={3} icon={false} lines={3} className="sm:grid-cols-1 md:grid-cols-1" />
    </ScreenSkeleton>
  );
}

/** Smart reply (`/weldmail/ai/smart-reply`): title, summary tiles, the email list beside the suggested replies. */
export function MailSmartReplySkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-7xl space-y-6 p-6">
      <PageHeaderSkeleton />
      <KpiGridSkeleton />
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="overflow-hidden rounded-lg border">
          <ListSkeleton rows={4} lines={3} />
        </div>
        <div className="overflow-hidden rounded-lg border">
          <ListSkeleton rows={3} avatar={false} lines={3} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** Mail setup (`/weldmail/setup`): the centred "connect your email" column with its method buttons. */
export function MailSetupSkeleton() {
  return (
    <ScreenSkeleton className="items-center justify-center px-6">
      <div className="flex w-full max-w-sm flex-col gap-5">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-20 w-full rounded-lg" />
        <Skeleton className="h-20 w-full rounded-lg" />
      </div>
    </ScreenSkeleton>
  );
}

/** Domains notice (`/weldmail/domains`): the centred icon, title, text and button. */
export function MailDomainsSkeleton() {
  return (
    <ScreenSkeleton className="items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center gap-3">
        <Skeleton className="size-10 rounded-full" />
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
        <Skeleton className="mt-1 h-9 w-32" />
      </div>
    </ScreenSkeleton>
  );
}

/** Link check (`/weldmail_/link`): the bare, centred card. */
export function MailLinkSkeleton() {
  return (
    <ScreenSkeleton className="items-center justify-center px-4 py-8">
      <div className="w-full max-w-lg space-y-4 rounded-xl border border-border p-6">
        <Skeleton className="h-6 w-48" />
        <SkeletonText lines={3} />
        <div className="flex justify-end gap-2">
          <Skeleton className="h-9 w-20" />
          <Skeleton className="h-9 w-28" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}
