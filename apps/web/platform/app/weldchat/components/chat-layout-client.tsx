import {
  useState,
  useRef,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  type CSSProperties,
} from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { getTranslations } from '@/lib/i18n';
import { useTranslations } from '@weldsuite/i18n/client';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import { usePathname } from '@/lib/router';
import { useWeldChatCall } from '@/contexts/weldchat-call-context';
import { AgentProfilePanel } from './agent-profile-panel';
import { ChatHeader } from './chat-header';
import { PinnedMessagesPanel } from './pinned-messages-panel';
import { ThreadPanel } from './thread-panel';
import { BookmarksPanel } from './bookmarks-panel';
import { ChatFiltersPanel } from './chat-filters-panel';
import { openConversationId, showsConversationList } from '../lib/route-segments';
import { ListDetailLayout } from '@weldsuite/ui/components/list-detail-layout';
import { ConversationActionsProvider } from './conversation-actions';
import { ConversationList } from './conversation-list';
import { useRememberLastConversation } from '../hooks/use-last-weldchat-page';
import { threadAfterChannelChange, threadMessageIdFor, type OpenThread } from '../lib/thread-state';
import { isInlineCall as isInlineCallFor } from '../lib/inline-call';
import { ChatContext, requestComposerFocus, type RightPanel, type ReplyTo, type EditingMessage, type ChatFilters } from './chat-context';
import { useEntitySheet } from '@/components/entity-sheet/use-entity-sheet';
import { useObjectPanel } from '@/components/object-panel';
import { WorkProvider, useWork } from '@/components/weldagent/work/work-context';
import { WorkSplit } from '@/components/weldagent/work/work-split';
import { ModuleContent } from '@/components/layout/module-content';
import { FLOATING_DRAWER_WIDTH } from '@/components/layout/floating-drawer';
export { useChatContext, type ReplyTo, type EditingMessage } from './chat-context';

/** Width of the conversation list beside an open chat: WeldMail's message list's. */
const CONVERSATION_LIST_WIDTH = 420;

/**
 * While a call is shown, the conversation list steps aside when the chat area
 * is narrower than this container size (72rem): beside the 420px list the
 * call keeps at least ~730px, enough for the stage and the controls. In a
 * narrower window the call takes the whole area instead of being squeezed.
 */
const LIST_HIDDEN_DURING_CALL_BELOW = '6xl';

/**
 * An open conversation takes the place of the list when the chat area is
 * narrower than this container size (56rem), as on a phone: on a tablet the
 * 420px list would leave it a strip too narrow to read.
 */
const LIST_HIDDEN_BELOW = '4xl';

export function ChatLayoutClient({ children }: Readonly<{ children: ReactNode }>) {
  const t = getTranslations('weldchat');
  const st = useTranslations();
  const pathname = usePathname();
  useRememberLastConversation();

  // Extract the open conversation from the URL for the right panel components.
  // Sibling routes (`dm`, `activity`, `drafts`, `directories`, `bookmarks`, `records`,
  // `search`, `thread`) are not conversations and never count as a channel id,
  // so they trigger no channel fetches or panels.
  const currentChannelId = openConversationId(pathname);

  // The right-hand rail: a thread, pinned messages, bookmarks or the filters. The
  // channel's people and details live in the object panel (ChannelPanel), not here.
  const [rightPanelState, setRightPanelState] = useState<RightPanel>(null);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  // The thread remembers the channel it was opened in: a thread is only valid
  // there, so switching channels must never carry it (and its parent message)
  // into the new channel's composer.
  const [thread, setThread] = useState<OpenThread | null>(null);
  const threadMessageId = threadMessageIdFor(thread, currentChannelId);
  const rightPanel: RightPanel = rightPanelState === 'thread' && !threadMessageId ? null : rightPanelState;
  const [replyTo, setReplyTo] = useState<ReplyTo | null>(null);
  const [editingMessage, setEditingMessage] = useState<EditingMessage | null>(null);
  const [filters, setFilters] = useState<ChatFilters>({ type: 'all', search: '', from: [], date: undefined });
  const [selectedProfileUserId, setSelectedProfileUserId] = useState<string | null>(null);
  const [selectedAgentProfileId, setSelectedAgentProfileId] = useState<string | null>(null);
  // Skip the slide-in animation when one panel is opened on top of another
  // (panel → panel swaps should be instant). Reset to false on close so a
  // fresh open animates normally.
  const [skipProfilePanelAnim, setSkipProfilePanelAnim] = useState(false);

  // Drop a thread that belongs to the previous channel, and a half-made reply /
  // edit, which also point at a message of the old channel. The panel itself is
  // derived from the thread (see `rightPanel`), so it is never closed
  // imperatively here: a thread opened for the NEW channel in the same commit
  // (a jump link to a thread reply) must survive.
  useEffect(() => {
    setThread((prev) => threadAfterChannelChange(prev, currentChannelId));
    setReplyTo(null);
    setEditingMessage(null);
  }, [currentChannelId]);

  // The ChannelPanel only opens when the user asks for it (the header's panel
  // button), never on navigation to a channel or DM.
  const { open: openObjectPanel, closeAll: closeAllObjectPanels, stack: objectPanelStack } = useObjectPanel();

  // Narrowing the window with a panel open would leave the fixed-width panel
  // squeezing the chat column to a sliver. Close it as soon as the viewport
  // drops below the desktop breakpoint.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 767px)');
    const handleChange = (event: MediaQueryListEvent) => {
      if (event.matches) closeAllObjectPanels();
    };
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, [closeAllObjectPanels]);

  // The ChannelPanel lives in the GLOBAL object-panel stack (rendered by
  // <ObjectPanelHost /> at the app-shell level), so without this it survives
  // navigation OUT of WeldChat and keeps appearing across the whole platform.
  // Scope its lifecycle to the WeldChat layout — exactly like the WeldAgent
  // panel, which unmounts with its module layout — by clearing the stack when
  // this layout unmounts (the user has left WeldChat entirely). Channel→channel
  // and channel→other-WeldChat-page navigation keeps this component mounted, so
  // this cleanup does NOT fire there (ObjectPanelHost's own pathname close
  // handles those).
  useEffect(() => {
    return () => {
      closeAllObjectPanels();
    };
  }, [closeAllObjectPanels]);

  const { isOpen: isEntitySheetOpen } = useEntitySheet();

  const { status: callStatus, channelId: callChannelId, isFullscreen: callFullscreen, isPiP: callPiP } = useWeldChatCall();
  const isInlineCall = isInlineCallFor(
    { status: callStatus, channelId: callChannelId, isFullscreen: callFullscreen, isPiP: callPiP },
    currentChannelId,
  );

  // The member detail panel always starts closed.
  const [memberDetailWidth, setMemberDetailWidth] = useState(0);

  // Track whether transitions should be enabled.
  // Disabled until the first user-driven panel toggle to prevent any load animation.
  const hasUserToggled = useRef(false);

  // Listen for member-detail-panel events to adjust content width
  useEffect(() => {
    const handler = (e: Event) => {
      const { isOpen, width } = (e as CustomEvent).detail;
      const newWidth = isOpen ? width : 0;

      // If user hasn't toggled yet and we already have the right width, ignore
      if (!hasUserToggled.current && newWidth === memberDetailWidth) return;

      setMemberDetailWidth(newWidth);
    };
    window.addEventListener('member-detail-panel', handler);
    return () => window.removeEventListener('member-detail-panel', handler);
  }, [memberDetailWidth]);

  // Mark that transitions can be enabled after user interacts
  useEffect(() => {
    const handler = () => {
      if (!hasUserToggled.current) {
        hasUserToggled.current = true;
      }
    };
    window.addEventListener('member-detail-panel-user-toggle', handler);
    return () => window.removeEventListener('member-detail-panel-user-toggle', handler);
  }, []);

  // The entity sheet is the active panel — enforce the one-panel rule by
  // hiding the chat's own right panel for the duration. Derived (not state),
  // so the close + outer width change + sheet slide-in all happen in the same
  // render frame — no useEffect round-trip, no flash. `rightPanel` state is
  // preserved untouched so the previous panel automatically returns when the
  // sheet closes.
  const effectiveRightPanel: RightPanel = isEntitySheetOpen ? null : rightPanel;

  // First time the entity sheet open state changes after mount, enable the
  // width transition so subsequent open/close animates instead of snapping.
  const isFirstSheetTickRef = useRef(true);
  useEffect(() => {
    if (isFirstSheetTickRef.current) {
      isFirstSheetTickRef.current = false;
      return;
    }
    if (!hasUserToggled.current) {
      hasUserToggled.current = true;
    }
  }, [isEntitySheetOpen]);

  // Entity sheet (customer / order / task / … detail) and the member-detail
  // panel both float over the chat content — letting them coexist stacks two
  // overlays on top of each other. When the entity sheet opens (e.g. user
  // clicked an `@customer` mention), close the member/agent profile panels so
  // only the entity sheet remains visible.
  useEffect(() => {
    if (isEntitySheetOpen) {
      setSelectedProfileUserId(null);
      setSelectedAgentProfileId(null);
    }
  }, [isEntitySheetOpen]);

  // The thread pane is a fixed column as wide as the WeldAgent panel. Opened
  // next to the channel details panel it squeezes the timeline to a sliver, so
  // opening a thread collapses the details panel (the user can reopen it).
  const openThread = useCallback((messageId: string) => {
    closeAllObjectPanels();
    setThread({ channelId: currentChannelId, messageId });
    setRightPanelState('thread');
    // A newly opened thread's composer focuses itself on mount, but reopening
    // the thread that is already open remounts nothing. Ask that composer for
    // focus once the menu has closed, so typing goes into the thread.
    requestComposerFocus(messageId);
  }, [closeAllObjectPanels, currentChannelId]);
  const closeThread = useCallback(() => {
    setThread(null);
    setRightPanelState(null);
  }, []);
  // Clicking a person opens the registered `team-member` object panel — the
  // same EntityDetailView shell as Person, Company and Channel — rather than
  // the bespoke TeamMemberDetailsPanel drawer. That drawer positioned itself
  // `fixed` outside the object-panel stack, so it neither cascaded nor
  // expanded like its siblings.
  const openUserProfile = useCallback((userId: string) => {
    // Only one side panel is visible at a time — replace whatever is open.
    closeAllObjectPanels();
    setSelectedAgentProfileId(null);
    openObjectPanel({ type: 'team-member', id: userId });
  }, [closeAllObjectPanels, openObjectPanel]);
  const closeUserProfile = useCallback(() => {
    closeAllObjectPanels();
  }, [closeAllObjectPanels]);
  const openAgentProfile = useCallback((agentId: string) => {
    const wasAnotherPanelOpen = objectPanelStack.length > 0 || selectedAgentProfileId !== null;
    setSkipProfilePanelAnim(wasAnotherPanelOpen);
    closeAllObjectPanels();
    setSelectedAgentProfileId(agentId);
  }, [closeAllObjectPanels, objectPanelStack.length, selectedAgentProfileId]);
  const closeAgentProfile = useCallback(() => {
    setSelectedAgentProfileId(null);
    setSkipProfilePanelAnim(false);
  }, []);

  // Clear the selected agent profile when navigating between channels/DMs.
  // The member panel now lives in the object-panel stack, which ObjectPanelHost
  // already closes on pathname change.
  useEffect(() => {
    setSelectedAgentProfileId(null);
  }, [currentChannelId]);

  const chatContextValue = useMemo(
    () => ({
      activeChannelId,
      setActiveChannelId,
      rightPanel,
      setRightPanel: setRightPanelState,
      threadMessageId,
      openThread,
      closeThread,
      replyTo,
      setReplyTo,
      editingMessage,
      setEditingMessage,
      filters,
      setFilters,
      selectedProfileUserId,
      openUserProfile,
      closeUserProfile,
      selectedAgentProfileId,
      openAgentProfile,
      closeAgentProfile,
    }),
    [
      activeChannelId,
      setActiveChannelId,
      rightPanel,
      setRightPanelState,
      threadMessageId,
      openThread,
      closeThread,
      replyTo,
      setReplyTo,
      editingMessage,
      setEditingMessage,
      filters,
      setFilters,
      selectedProfileUserId,
      openUserProfile,
      closeUserProfile,
      selectedAgentProfileId,
      openAgentProfile,
      closeAgentProfile,
    ],
  );

  return (
    <BreadcrumbProvider defaultBreadcrumbs={[{ label: st('sweep.weldchat.breadcrumb.chat'), href: '/weldchat' }]}>
      <ChatContext.Provider value={chatContextValue}>
        <ConversationActionsProvider>
        <div className="flex-1 flex flex-col min-h-0 h-full overflow-hidden">
          <ChatHeader />

          <ModuleContent>
            <WorkProvider agentName={getTranslations('common').ai.chat.generalAgent}>
            <ConversationListFrame pathname={pathname} hasConversation={!!currentChannelId} isInlineCall={isInlineCall}>
            <CloseWorkOnLeave channelId={currentChannelId} />
            <div className="@container relative flex flex-1 min-w-0 h-full overflow-hidden">
              <WorkSplit className="flex-1 min-w-0" beside={!!effectiveRightPanel && !isInlineCall}>
                {children}
              </WorkSplit>

              {/* Beside the channel the panel is as wide as the WeldAgent panel
                  (FLOATING_DRAWER_WIDTH). When the chat area is narrower than
                  48rem that would squeeze the timeline to a few words per
                  line, so there the panel slides over it. */}
              {effectiveRightPanel && currentChannelId && !isInlineCall && (
                <div
                  style={{ '--chat-side-panel-width': `${FLOATING_DRAWER_WIDTH}px` } as CSSProperties}
                  className="max-md:fixed max-md:inset-0 max-md:z-40 max-md:bg-background max-md:flex max-md:flex-col md:w-(--chat-side-panel-width) md:flex-shrink-0 md:border-l md:@max-3xl:absolute md:@max-3xl:inset-y-0 md:@max-3xl:right-0 md:@max-3xl:z-30 md:@max-3xl:max-w-full md:@max-3xl:bg-background md:@max-3xl:shadow-xl h-full overflow-hidden">
                  {/* Mobile-only close bar. On md+ this is hidden because each
                      panel has its own internal header / close affordance. */}
                  <div className="md:hidden flex items-center justify-end px-2 py-2 border-b flex-shrink-0">
                    <Button
                      variant="ghost"
                      type="button"
                      onClick={() => {
                        if (effectiveRightPanel === 'thread') {
                          closeThread();
                        } else {
                          setRightPanelState(null);
                        }
                      }}
                      aria-label={t.closePanel}
                      className="p-2 -m-1 rounded-md hover:bg-accent text-muted-foreground hover:text-foreground"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
                    </Button>
                  </div>
                  {/* `md:contents` removes this wrapper on desktop so the
                      original layout (children direct inside the panel's box)
                      is preserved. On mobile, flex-1/min-h-0/overflow-hidden
                      makes the panel fill the remaining height below the
                      close bar. */}
                  <div className="max-md:flex-1 max-md:min-h-0 max-md:overflow-hidden md:contents">
                    {effectiveRightPanel === 'pinned' && <PinnedMessagesPanel channelId={currentChannelId} />}
                    {effectiveRightPanel === 'bookmarks' && <BookmarksPanel />}
                    {effectiveRightPanel === 'filters' && <ChatFiltersPanel />}
                    {effectiveRightPanel === 'thread' && threadMessageId && (
                      <ThreadPanel key={`${currentChannelId}:${threadMessageId}`} channelId={currentChannelId} messageId={threadMessageId} />
                    )}
                  </div>
                </div>
              )}
            </div>
            </ConversationListFrame>
            </WorkProvider>
          </ModuleContent>
        </div>

        {/* The member panel is rendered by <ObjectPanelHost /> at the app-shell
            level now, from the `team-member` entry openUserProfile pushes onto
            the object-panel stack — same as Person, Company and Channel. */}

        {selectedAgentProfileId && (
          <AgentProfilePanel
            agentId={selectedAgentProfileId}
            isOpen
            onClose={closeAgentProfile}
            skipAnimation={skipProfilePanelAnim}
          />
        )}
        </ConversationActionsProvider>
      </ChatContext.Provider>
    </BreadcrumbProvider>
  );
}

/** Closes the work an agent showed when another conversation opens: it belongs to the one it was shown in. */
function CloseWorkOnLeave({ channelId }: Readonly<{ channelId: string | null }>) {
  const close = useWork()?.close;
  useEffect(() => () => close?.(), [channelId, close]);
  return null;
}

/**
 * The conversation list beside the chat, as WeldMail's message list sits
 * beside a message, on the pages that are conversations (and the WeldChat
 * home). On a phone and a tablet the list fills the screen until a conversation
 * is open (LIST_HIDDEN_BELOW), and it makes room for a call sooner (see
 * LIST_HIDDEN_DURING_CALL_BELOW).
 */
function ConversationListFrame({
  pathname,
  hasConversation,
  isInlineCall,
  children,
}: Readonly<{ pathname: string | null; hasConversation: boolean; isInlineCall: boolean; children: ReactNode }>) {
  if (!showsConversationList(pathname)) return <>{children}</>;
  // Work an agent showed needs the room next to the chat as much as a call does.
  const workOpen = !!useWork()?.open;
  return (
    <ListDetailLayout
      list={<ConversationList />}
      listWidth={CONVERSATION_LIST_WIDTH}
      isDetailSelected={hasConversation}
      listHiddenBelow={isInlineCall || workOpen ? LIST_HIDDEN_DURING_CALL_BELOW : LIST_HIDDEN_BELOW}
      className="bg-background"
      listClassName="bg-background"
    >
      {children}
    </ListDetailLayout>
  );
}
