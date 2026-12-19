import { useMatches } from '@tanstack/react-router';
import {
  AppHeaderSkeleton,
  ListSkeleton,
  ScreenSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@/lib/utils';
import { MatchedScreenSkeleton, RoutePendingSkeleton } from '@/components/route-pending-skeleton';
import { ChatPageSkeleton } from './components/chat-page-skeleton';

/*
 * WeldChat's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/**
 * An open conversation (`/weldchat/$channelId`, `/weldchat/dm/$userId`, group
 * DMs and a thread): the channel header, message rows and the composer. The
 * conversation list beside it belongs to the module layout, not to the screen.
 */
export function ChatConversationSkeleton() {
  return <ChatPageSkeleton />;
}

/** The home (`/weldchat`): it opens the last or default conversation, so the conversation's shape, desktop only. */
export function ChatHomeSkeleton() {
  return (
    <ScreenSkeleton className="hidden md:flex">
      <ChatPageSkeleton />
    </ScreenSkeleton>
  );
}

/** The pane with no conversation open (`/weldchat/dm`): a centred placeholder, desktop only. */
export function ChatEmptyPaneSkeleton() {
  return (
    <ScreenSkeleton className="hidden items-center justify-center gap-3 md:flex">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-4 w-64" />
    </ScreenSkeleton>
  );
}

/** Activity (`/weldchat/activity`): the activity feed. */
export function ChatActivitySkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} create={false} />
      <TableSkeleton columns={3} />
    </ScreenSkeleton>
  );
}

/** Saved items (`/weldchat/bookmarks`) and drafts (`/weldchat/drafts`): a list of messages. */
export function ChatMessageListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} create={false} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** Directories (`/weldchat/directories`): the people list. */
export function ChatDirectoriesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={1} create={false} />
      <TableSkeleton columns={3} />
    </ScreenSkeleton>
  );
}

/** Record chats (`/weldchat/records`): the list of chats about records. */
export function ChatRecordsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} create={false} />
      <TableSkeleton columns={3} />
    </ScreenSkeleton>
  );
}

/** The routes that sit beside the conversation list, and whether they open a conversation. */
const CONVERSATION_LIST_ROUTES = new Map<string, boolean>([
  ['/weldchat/', false],
  ['/weldchat/dm/', false],
  ['/weldchat/$channelId/', true],
  ['/weldchat/$channelId/thread/$messageId', true],
  ['/weldchat/dm/$userId', true],
  ['/weldchat/dm/group/$channelId', true],
]);

/**
 * The module's own pending UI and loading gate. The conversation list beside
 * a chat is drawn by the module layout (a leaf's skeleton covers only the
 * pane), so while the module loads, a chat screen gets the list drawn around
 * its pane below the module header; every other screen gets the default.
 */
export function ChatModuleSkeleton() {
  const matches = useMatches();
  const leafId = matches.at(-1)?.routeId ?? '';
  const opensConversation = CONVERSATION_LIST_ROUTES.get(leafId);
  if (opensConversation === undefined) return <RoutePendingSkeleton />;
  return (
    <ScreenSkeleton>
      <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={cn(
            'w-full flex-col overflow-hidden md:flex md:w-[420px] md:shrink-0 md:border-r',
            opensConversation ? 'hidden' : 'flex',
          )}
        >
          <ToolbarSkeleton filters={1} actions={1} create={false} />
          <ListSkeleton rows={9} lines={2} />
        </div>
        <div className={cn('min-w-0 flex-1 flex-col overflow-hidden md:flex', opensConversation ? 'flex' : 'hidden')}>
          <MatchedScreenSkeleton />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The call window (`/call-room`): the dark call screen with its header, participant tiles and controls. */
export function ChatCallRoomSkeleton() {
  return (
    <ScreenSkeleton className="fixed inset-0 bg-zinc-950">
      <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
        <Skeleton className="h-4 w-24 bg-zinc-800" />
        <Skeleton className="h-4 w-12 bg-zinc-800" />
      </div>
      <div className="grid flex-1 auto-rows-fr gap-2 p-4 md:grid-cols-2">
        <Skeleton className="size-full rounded-lg bg-zinc-800" />
        <Skeleton className="hidden size-full rounded-lg bg-zinc-800 md:block" />
      </div>
      <div className="flex items-center justify-center gap-4 border-t border-zinc-800 py-6">
        <Skeleton className="size-12 rounded-full bg-zinc-800" />
        <Skeleton className="size-12 rounded-full bg-zinc-800" />
        <Skeleton className="size-12 rounded-full bg-zinc-800" />
      </div>
    </ScreenSkeleton>
  );
}
