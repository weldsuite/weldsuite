import { useEffect, useMemo, useRef, useState } from 'react';
import { useUser } from '@/lib/auth';
import { usePathname, useRouter, useSearchParams } from '@/lib/router';
import { DeskSplitLayout, InboxLayout } from './inbox-layout';
import { ConversationList } from './conversation-list';
import { ConversationPane } from './conversation-pane';
import { EmptyConversationPane } from './empty-conversation-pane';
import { useDeskInboxLive } from '@/hooks/welddesk/use-desk-live';
import { applyInboxView, readInboxView, type InboxView } from './inbox-view';
import { DeskWaitingCalls } from '@/components/welddesk/phone/desk-waiting-calls';

const RESERVED_INBOX_SEGMENTS = new Set([
  'all',
  'archived',
  'chat',
  'discord',
  'email',
  'phone',
  'slack',
  'team',
]);

type InboxChannel = 'phone' | 'email' | 'messenger';

const CHANNEL_BY_SEGMENT: Record<string, InboxChannel | undefined> = {
  phone: 'phone',
  email: 'email',
  chat: 'messenger',
};

const SEGMENT_BY_CHANNEL: Record<InboxChannel, string> = {
  phone: 'phone',
  email: 'email',
  messenger: 'chat',
};

const SEARCH_DEBOUNCE_MS = 300;

/**
 * The list's search box: what is typed shows at once and goes to the address
 * once typing pauses. A search changed there (a sidebar link, the back button)
 * comes back into the box.
 */
function useSearchInAddress(inAddress: string, write: (search: string) => void) {
  const [search, setSearch] = useState(inAddress);
  const writtenRef = useRef(inAddress);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writeRef = useRef(write);
  useEffect(() => {
    writeRef.current = write;
  });
  const cancel = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };
  useEffect(() => cancel, []);
  useEffect(() => {
    if (inAddress === writtenRef.current) return;
    writtenRef.current = inAddress;
    cancel();
    setSearch(inAddress);
  }, [inAddress]);

  const change = (next: string) => {
    setSearch(next);
    cancel();
    timerRef.current = setTimeout(() => {
      writtenRef.current = next.trim();
      writeRef.current(next.trim());
    }, SEARCH_DEBOUNCE_MS);
  };
  return [search, change] as const;
}

interface InboxPageProps {
  conversationId?: string;
  /** When set, list is filtered to this desk channel (e.g. phone inbox). */
  channel?: InboxChannel;
}

export function InboxPage({ conversationId, channel }: Readonly<InboxPageProps>) {
  const selectedId =
    conversationId && !RESERVED_INBOX_SEGMENTS.has(conversationId) ? conversationId : undefined;
  const { user } = useUser();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // In the address: opening a ticket goes to another route, and the list must look the same there.
  const view = readInboxView(searchParams);
  const { assignee: assigneeFilter } = view;

  const hrefWith = (path: string, change: Partial<InboxView> = {}) => {
    const params = applyInboxView(new URLSearchParams(searchParams.toString()), change);
    const query = params.toString();
    return query ? `${path}?${query}` : path;
  };
  const changeView = (change: Partial<InboxView>) => router.replace(hrefWith(pathname, change));
  const [search, setSearch] = useSearchInAddress(view.search, (next) => changeView({ search: next }));

  // One hub subscription for the whole inbox: list + open thread stay live.
  useDeskInboxLive();

  const channelFromSegment =
    conversationId && RESERVED_INBOX_SEGMENTS.has(conversationId)
      ? CHANNEL_BY_SEGMENT[conversationId]
      : undefined;

  const activeChannel = channel ?? channelFromSegment;
  // Waiting calls belong where a call can land: the views across every channel
  // (all open, mine, unassigned) and the phone inbox, not the chat or email inbox.
  const showWaitingCalls = activeChannel === undefined || activeChannel === 'phone';

  const filters = useMemo(() => {
    const base: { assigneeId?: string; unassigned?: boolean; channel?: InboxChannel; q?: string } = {};
    if (assigneeFilter === 'mine' && user?.id) base.assigneeId = user.id;
    if (assigneeFilter === 'unassigned') base.unassigned = true;
    if (activeChannel) base.channel = activeChannel;
    if (view.search) base.q = view.search;
    return base;
  }, [assigneeFilter, user?.id, activeChannel, view.search]);

  // Stay in the channel inbox, and in the view, the conversation is opened from; a search still being typed goes along.
  const inboxPath = activeChannel ? `/welddesk/inbox/${SEGMENT_BY_CHANNEL[activeChannel]}` : '/welddesk/inbox';
  const hrefOf = (id: string) => hrefWith(`${inboxPath}/${id}`, { search: search.trim() });

  return (
    <InboxLayout>
      <DeskSplitLayout
        detailOpen={selectedId !== undefined}
        list={
          <div className="flex h-full min-h-0 flex-col">
            <div className="min-h-0 flex-1">
              <ConversationList
                filters={filters}
                state={view.state}
                onStateChange={(state) => changeView({ state })}
                sort={view.sort}
                onSortChange={(sort) => changeView({ sort })}
                assigneeFilter={assigneeFilter}
                onAssigneeFilterChange={(assignee) => changeView({ assignee })}
                ticketFilters={view.ticket}
                onTicketFiltersChange={(ticket) => changeView({ ticket })}
                search={search}
                onSearchChange={setSearch}
                hrefOf={hrefOf}
                selectedId={selectedId}
                onSelect={(id) => router.push(hrefOf(id))}
                header={showWaitingCalls ? <DeskWaitingCalls /> : undefined}
              />
            </div>
          </div>
        }
        detail={
          selectedId ? (
            <ConversationPane conversationId={selectedId} onBack={() => router.push(hrefWith(inboxPath))} />
          ) : (
            <EmptyConversationPane />
          )
        }
      />
    </InboxLayout>
  );
}
