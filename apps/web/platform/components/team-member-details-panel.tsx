import * as React from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  X,
  Mail,
  Shield,
  ShieldCheck,
  Eye,
  Crown,
  User,
  Package as PackageIcon,
  Loader2,
  SquareActivity,
  Maximize,
  Minimize,
  LayoutDashboard,
  MessagesSquare,
  Phone,
  Video,
  Clock,
  Users,
  PanelLeftOpen,
  PanelRightOpen,
} from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { MemberAvatar } from '@/components/member-avatar';
import { Switch } from '@weldsuite/ui/components/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@weldsuite/ui/components/select';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { DrawerFieldSettings } from '@weldsuite/ui/components/drawer-field-settings';
import { useDrawerFieldVisibility } from '@/hooks/use-drawer-field-visibility';
import { cn } from '@/lib/utils';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { toast } from 'sonner';
import { useNavigate } from '@tanstack/react-router';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useDmByUser, weldchatKeys, mergeMessageIntoCache, updateMessageInCache, removeMessageFromCache, type ChatMessage } from '@/hooks/queries/use-weldchat-queries';
import { useWeldChatRoom } from '@/hooks/weldchat/use-weldchat-room';
import {
  useWeldChatMessagesRealtime,
  type WeldChatRealtimeMessage,
  type WeldChatRealtimeMessageUpdate,
} from '@/hooks/weldchat/use-weldchat-messages-realtime';
import { useWeldChatPresence } from '@/hooks/weldchat/use-weldchat-presence';
import { MessageList } from '@/app/weldchat/components/message-list';
import { MessageInput } from '@/app/weldchat/components/message-input';
import { ChatContext, type ReplyTo, type EditingMessage, type RightPanel, type ChatFilters } from '@/app/weldchat/components/chat-context';
import {
  useMemberApps,
  useMemberPermissions,
  useUpdateMember,
  useUpdateMemberRole,
  useWorkspaceRoles,
  useToggleMemberApp,
  useMemberWorkingHours,
  useUpdateMemberWorkingHours,
  type WorkingHours,
} from '@/hooks/queries/use-settings-queries';
import { WorkingHoursEditor, DEFAULT_HOURS } from '@/components/working-hours/working-hours-editor';
import { MemberAppPermissions } from '@/components/settings/member-app-permissions';
import { useComposeSafe } from '@/contexts/compose-context';
import { isFeatureAvailable, isModuleOffered } from '@/lib/edition';
import { ActivitySection } from '@/components/customer-detail/sections/activity-section';
import type { Customer } from '@/components/customer-detail/types';
import type { TeamMember } from '@/components/settings/team-section';
import type { MemberAppAssignment } from '@/lib/api/types/rbac.types';
import { StatusDot, type PresenceStatus } from '@weldsuite/ui/components/status-dot';
import { usePresence } from '@/contexts/presence-context';
import { useWeldChatCall } from '@/contexts/weldchat-call-context';
import { useMemberProfile } from '@/hooks/queries/use-team-queries';
import { OverviewTab as MemberOverviewTab } from '@/components/team-member-panel/tabs/overview-tab';
import { getRoleLabel, memberRoleValue } from '@/components/team-member-panel/role-label';
import { CommonTab as MemberCommonTab } from '@/components/team-member-panel/tabs/common-tab';
import { ActivityTab as MemberActivityTab } from '@/components/team-member-panel/tabs/activity-tab';
import { useAuth } from '@/lib/auth';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { APP_REGISTRY } from '@/lib/apps/app-registry';
import { useTheme } from '@/hooks/use-theme';
import { isPendingInvitee } from '@/app/weldchat/lib/dm-availability';

// ─── Unified Type ────────────────────────────────────────────────────

export interface TeamMemberDetail {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  role: string; // System tier: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER'
  /** Custom workspace role id when the member is assigned a non-system role. */
  roleId?: string | null;
  status: 'ACTIVE' | 'PENDING' | 'INACTIVE';
  joinedAt: Date | string;
  auth0Id?: string | null;
  userId?: string | null;
  workspaces?: Array<{ id: string; name: string; slug: string }>;
  allocationPercentage?: number;
  hoursPerWeek?: string | null;
  isActive?: boolean;
  /** INTERNAL, EXTERNAL_GUEST or EMPLOYEE (fixed My HR + WeldChat access, no role). */
  memberType?: string;
}

// ─── Adapter Functions ───────────────────────────────────────────────

export function fromTeamMember(member: TeamMember): TeamMemberDetail {
  const isPending = member.status === 'PENDING' || (!member.auth0Id && member.status !== 'ACTIVE');
  let status: TeamMemberDetail['status'] = 'INACTIVE';
  if (isPending) {
    status = 'PENDING';
  } else if (member.status === 'ACTIVE') {
    status = 'ACTIVE';
  }
  return {
    id: member.id,
    name: member.name || 'Unknown',
    email: member.email,
    avatar: member.picture ?? undefined,
    role: member.workspaceRole || 'MEMBER',
    roleId: member.workspaceRoleId ?? null,
    status,
    joinedAt: member.createdAt,
    auth0Id: member.auth0Id,
    userId: member.userId,
    workspaces: member.workspaces,
    hoursPerWeek: member.hoursPerWeek,
    memberType: member.memberType,
  };
}

interface ProjectMemberInput {
  id: string;
  userId: string;
  role: string;
  isActive: boolean;
  joinedAt: string;
  allocationPercentage?: number;
  user?: {
    id: string;
    name: string;
    email: string;
    avatar?: string;
  };
}

export function fromProjectMember(member: ProjectMemberInput): TeamMemberDetail {
  return {
    id: member.id,
    name: member.user?.name || 'Unknown User',
    email: member.user?.email || '',
    avatar: member.user?.avatar,
    role: member.role.toUpperCase(),
    status: member.isActive ? 'ACTIVE' : 'INACTIVE',
    joinedAt: member.joinedAt,
    userId: member.userId,
    allocationPercentage: member.allocationPercentage,
    isActive: member.isActive,
  };
}

// ─── Panel Props ─────────────────────────────────────────────────────

export interface TeamMemberDetailsPanelProps {
  member: TeamMemberDetail | null;
  isOpen: boolean;
  onClose: () => void;
  canManageMembers: boolean;
  onRemoveMember: (memberId: string) => void;
  onMemberUpdated: () => void;
  context: 'settings' | 'projects';
  onRoleChange?: (memberId: string, newRole: string) => Promise<void>;
  closeIcon?: React.ReactNode;
  skipAnimation?: boolean;
  /** When true, skip the outer fixed-position wrapper and render only the inner content. */
  renderContentOnly?: boolean;
  /** When true, hide the embedded DM chat (e.g. when already viewing the DM conversation). */
  hideMessages?: boolean;
  /** Initial value for the expanded state. Defaults to false (collapsed side panel). */
  defaultExpanded?: boolean;
  /** Override the Maximize button click. When provided, the panel does NOT toggle internal state — the host decides what happens (e.g. navigate to a dedicated route). */
  onExpand?: (memberId: string) => void;
  /** Override the in-expanded "collapse" button. When provided, the panel does NOT toggle internal state. */
  onCollapse?: () => void;
}

type MemberTab = 'messages' | 'profile' | 'notes' | 'common' | 'activity' | 'overview' | 'permissions' | 'working-hours';

type Translate = (path: string, params?: Record<string, unknown>) => string;

const getBaseTabItems = (t: Translate): PageTab[] => [
  { id: 'profile', label: t('projects.memberDetails.tabs.details'), icon: LayoutDashboard },
  { id: 'messages', label: t('projects.memberDetails.tabs.messages'), icon: MessagesSquare },
  { id: 'common', label: t('projects.memberDetails.tabs.common'), icon: Users },
];

const getActivityTabItem = (t: Translate): PageTab => ({ id: 'activity', label: t('projects.memberDetails.tabs.activity'), icon: SquareActivity });

/** Private people set a member's role; roles per app and working hours are for companies. */
const BUSINESS_TABS: ReadonlySet<string> = new Set(['permissions', 'working-hours']);

const getExpandedTabItems = (t: Translate): PageTab[] => [
  { id: 'overview', label: t('projects.memberDetails.tabs.details'), icon: LayoutDashboard },
  { id: 'common', label: t('projects.memberDetails.tabs.common'), icon: Users },
  { id: 'activity', label: t('projects.memberDetails.tabs.activity'), icon: SquareActivity },
  { id: 'permissions', label: t('projects.memberDetails.tabs.permissions'), icon: Shield },
  { id: 'working-hours', label: t('projects.memberDetails.tabs.workingHours'), icon: Clock },
];

/**
 * Edition flags (4.F3): the messages tab is a WeldChat DM. Someone who hasn't
 * accepted their invitation has none yet.
 */
function shouldHideMessages(hideMessages: boolean | undefined, member: TeamMemberDetail | null): boolean {
  return Boolean(hideMessages) || !isModuleOffered('chat') || isPendingInvitee(member ?? {});
}

/**
 * The panel's mail and chat actions, or undefined for one this deployment
 * can't offer (edition flags, 4.F3): no compose panel without WeldMail, no DM
 * without WeldChat.
 */
function useMemberContactActions(onClose: () => void, member: TeamMemberDetail | null) {
  const composeContext = useComposeSafe();
  const navigate = useNavigate();
  const composeEmail = composeContext
    ? (email: string) => composeContext.openCompose({ to: email })
    : undefined;
  // No DM with an invitee; the expanded view's chat button and sidebar hang off this too.
  const openChat = isModuleOffered('chat') && !isPendingInvitee(member ?? {})
    ? (userId: string) => {
        navigate({ to: '/weldchat/dm/$userId', params: { userId } });
        onClose();
      }
    : undefined;
  return { composeEmail, openChat };
}

function EmbeddedDmChat({ targetUserId }: Readonly<{ targetUserId: string }>) {
  const t = useTranslations();
  const { data, isLoading } = useDmByUser(targetUserId);
  const queryClient = useQueryClient();
  const [rightPanel, setRightPanel] = useState<RightPanel>(null);
  const [threadMessageId, setThreadMessageId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyTo | null>(null);
  const [editingMessage, setEditingMessage] = useState<EditingMessage | null>(null);
  const [filters, setFilters] = useState<ChatFilters>({ type: 'all', search: '', from: [], date: undefined });

  const chatContextValue = React.useMemo(() => ({
    activeChannelId: null,
    setActiveChannelId: () => {},
    rightPanel,
    setRightPanel,
    threadMessageId,
    openThread: (messageId: string) => setThreadMessageId(messageId),
    closeThread: () => setThreadMessageId(null),
    replyTo,
    setReplyTo,
    editingMessage,
    setEditingMessage,
    filters,
    setFilters,
    selectedProfileUserId: null,
    openUserProfile: () => {},
    closeUserProfile: () => {},
    selectedAgentProfileId: null,
    openAgentProfile: () => {},
    closeAgentProfile: () => {},
  }), [rightPanel, threadMessageId, replyTo, editingMessage, filters]);

  const channel = data?.data;
  const channelId = channel?.id;

  const { client: room } = useWeldChatRoom(channelId ?? null);

  const onMessageCreated = useCallback((message: WeldChatRealtimeMessage) => {
    if (!channelId) return;
    // WeldChatRealtimeMessage and the cache's ChatMessage model overlapping
    // but independently-declared message shapes — bridge with an assertion.
    mergeMessageIntoCache(queryClient, channelId, message as unknown as ChatMessage);
    queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
    queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });
  }, [channelId, queryClient]);

  const onMessageUpdated = useCallback((message: WeldChatRealtimeMessageUpdate) => {
    if (!channelId) return;
    updateMessageInCache(queryClient, channelId, message.id, message as unknown as Record<string, unknown>);
  }, [channelId, queryClient]);

  const onMessageDeleted = useCallback((messageId: string) => {
    if (!channelId) return;
    removeMessageFromCache(queryClient, channelId, messageId);
  }, [channelId, queryClient]);

  useWeldChatMessagesRealtime(room, channelId ?? null, {
    onMessageCreated,
    onMessageUpdated,
    onMessageDeleted,
  });

  useWeldChatPresence(room);

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 py-8">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{t('projects.memberDetails.loading')}</span>
      </div>
    );
  }

  if (!channelId) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
        {t('projects.memberDetails.startConversation')}
      </div>
    );
  }

  return (
    <ChatContext.Provider value={chatContextValue}>
      <div className="flex-1 flex flex-col min-h-0">
        <MessageList channelId={channelId} client={room} />
        <MessageInput channelId={channelId} client={room} />
      </div>
    </ChatContext.Provider>
  );
}


export function TeamMemberDetailsPanel({
  member,
  isOpen,
  onClose,
  canManageMembers,
  onRemoveMember,
  onMemberUpdated,
  context,
  onRoleChange,
  closeIcon,
  skipAnimation,
  renderContentOnly,
  hideMessages: hideMessagesProp,
  defaultExpanded = false,
  onExpand,
  onCollapse,
}: Readonly<TeamMemberDetailsPanelProps>) {
  const t = useTranslations();
  const hideMessages = shouldHideMessages(hideMessagesProp, member);
  const width = '480px';
  const widthNum = 480;
  const { getClient } = useAppApiClient();
  const [updatingApps, setUpdatingApps] = useState<Record<string, boolean>>({});

  // Workspace-level admin check — independent of the caller's canManageMembers
  // (which is specific to the enclosing context, e.g. "can remove from project").
  // Anyone with team:read (or owner) can view another member's activity.
  const perms = usePermissionsMaybe();
  const viewerIsWorkspaceAdmin = !!perms && (perms.isOwner || perms.canAny('team:read', 'team:update'));
  // localRole is the value driving the role <Select>. For custom roles we use
  // `member.roleId` (the row in the roles table); for system roles we use
  // `member.role` (the system tier string OWNER/ADMIN/MEMBER/VIEWER).
  const [localRole, setLocalRole] = useState(member?.roleId || member?.role || 'MEMBER');
  const [activeTab, setActiveTab] = useState<MemberTab>(defaultExpanded ? 'overview' : 'profile');
  // `isExpanded` — the user's *intent* (flips immediately on click, drives the
  // width animation).
  // `renderExpanded` — *which subtree* to render. Decoupled from intent so the
  // heavy expanded layout (with chat panel + queries) doesn't commit at the
  // exact moment the width is animating, which starves the compositor and
  // makes the panel briefly disappear/flicker. On expand we swap the layout
  // immediately and let the width grow around it; on collapse we keep the
  // expanded layout rendered for the duration of the shrink and only swap to
  // the compact layout once the width animation has finished.
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const [renderExpanded, setRenderExpanded] = useState(defaultExpanded);

  const TEAM_MEMBER_CHAT_OPEN_KEY = 'team-member-panel-chat-open';
  const [chatPanelOpen, setChatPanelOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const raw = window.localStorage.getItem(TEAM_MEMBER_CHAT_OPEN_KEY);
    if (raw === null) return true;
    return raw === 'true';
  });
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(TEAM_MEMBER_CHAT_OPEN_KEY, chatPanelOpen ? 'true' : 'false');
  }, [chatPanelOpen]);
  const DEFAULT_TEAM_MEMBER_CHAT_WIDTH = 500;
  const MIN_TEAM_MEMBER_CHAT_WIDTH = 320;
  const MAX_TEAM_MEMBER_CHAT_WIDTH = 1100;
  // Chat panel width is always the standard 500px on every load and every
  // panel open. Not persisted — drag-resizes apply only to the current
  // session and reset on reload / reopen.
  const [chatPanelWidth, setChatPanelWidth] = useState<number>(DEFAULT_TEAM_MEMBER_CHAT_WIDTH);
  const toggleChatPanel = useCallback(() => {
    setChatPanelOpen((wasOpen) => {
      // Reopening the chat resets the width to the default. We deliberately
      // do NOT remember the user's last drag-resized width across close/open
      // cycles — the user expects a fresh default every time the chat
      // reappears, even if they previously dragged it wider or narrower.
      if (!wasOpen) setChatPanelWidth(DEFAULT_TEAM_MEMBER_CHAT_WIDTH);
      return !wasOpen;
    });
  }, []);

  const chatResizeDragRef = useRef(false);
  const handleChatResizePointerDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    chatResizeDragRef.current = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, []);
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!chatResizeDragRef.current) return;
      const next = Math.max(
        MIN_TEAM_MEMBER_CHAT_WIDTH,
        Math.min(MAX_TEAM_MEMBER_CHAT_WIDTH, window.innerWidth - e.clientX),
      );
      setChatPanelWidth(next);
    };
    const onPointerUp = () => {
      if (!chatResizeDragRef.current) return;
      chatResizeDragRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    return () => {
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const {
    isFieldVisible: isCollapsedTabVisible,
    fields: collapsedTabFields,
    fieldVisibility: collapsedTabVisibility,
    toggleField: toggleCollapsedTab,
    resetToDefaults: resetCollapsedTabs,
  } = useDrawerFieldVisibility('team-member-detail-panel');

  // Smooth width transition when toggling expand. Uses the same easing as the
  // customer detail panel so cross-panel transitions feel consistent.
  //
  // Important timing detail: the maximize/minimize click handlers (below) set
  // `animatingWidth` and `renderExpanded` *synchronously alongside*
  // `isExpanded` so that all three flip in a single React render. If we set
  // them later (e.g. from a `useEffect` keyed on `isExpanded`), the first
  // render after the click would commit a width change with no transition
  // active — the browser would snap to the new width and the transition we
  // add on the second render has nothing to interpolate. Batching them into
  // one render lets the browser see "width changed AND a transition is
  // active" in the same paint, which is the condition that triggers the
  // animation.
  const PANEL_TRANSITION_MS = 300;
  const PANEL_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';
  const [animatingWidth, setAnimatingWidth] = useState(false);
  const animTimerRef = useRef<number | null>(null);
  const clearAnimTimer = useCallback(() => {
    if (animTimerRef.current !== null) {
      window.clearTimeout(animTimerRef.current);
      animTimerRef.current = null;
    }
  }, []);
  useEffect(() => () => clearAnimTimer(), [clearAnimTimer]);

  // Maximize / minimize handlers.
  //
  // Both follow the same sequence: flip the local `isExpanded` state so the
  // width animation plays in the current panel, then (if the host wants to
  // navigate) call back AFTER the animation finishes. The destination route is
  // expected to mount the panel with `skipAnimation=true` so the user perceives
  // a single continuous resize rather than a remount-and-reanimate.
  //
  // The nav callback is fired via `navTimerRef`, which we clear on unmount and
  // on every fresh maximize/minimize click. That prevents a stale "navigate to
  // expanded" from firing after the user already closed the panel, and stops
  // rapid double-clicks from firing the host callback twice.
  const navTimerRef = useRef<number | null>(null);
  const clearNavTimer = useCallback(() => {
    if (navTimerRef.current !== null) {
      window.clearTimeout(navTimerRef.current);
      navTimerRef.current = null;
    }
  }, []);

  // Tab id mapping between collapsed and expanded views. Collapsed uses
  // 'profile' (and exposes a 'messages' tab); expanded uses 'overview' and has
  // no messages tab. Without this remap, the user's selected tab disappears
  // when toggling and the content area renders blank.
  const mapTabToExpanded = (tab: MemberTab): MemberTab => {
    switch (tab) {
      case 'profile':
      case 'messages':
        return 'overview';
      default:
        return tab;
    }
  };
  const mapTabToCollapsed = (tab: MemberTab): MemberTab => {
    switch (tab) {
      case 'overview':
      case 'working-hours':
        return 'profile';
      default:
        return tab;
    }
  };

  const handleMaximize = useCallback(() => {
    if (!member) return;

    // All four state updates batch into a single render so that the browser's
    // first paint after the click already has both the new width AND the
    // active CSS transition — that's what makes the width grow animate
    // smoothly instead of snapping. `renderExpanded` swaps the layout
    // immediately so the chat panel + tabs settle while the width opens
    // around them.
    clearAnimTimer();
    setAnimatingWidth(true);
    setRenderExpanded(true);
    setIsExpanded(true);
    setActiveTab((t) => mapTabToExpanded(t));

    animTimerRef.current = window.setTimeout(() => {
      animTimerRef.current = null;
      setAnimatingWidth(false);
    }, PANEL_TRANSITION_MS);

    if (onExpand) {
      clearNavTimer();
      const memberId = member.id;
      navTimerRef.current = window.setTimeout(() => {
        navTimerRef.current = null;
        onExpand(memberId);
      }, PANEL_TRANSITION_MS);
    }
  }, [member, onExpand, clearAnimTimer, clearNavTimer]);

  const handleMinimize = useCallback(() => {
    // Collapse: swap to the compact layout immediately so the *narrower*
    // collapsed tabs row is what animates as the width shrinks. Keeping the
    // expanded tabs rendered through the resize (the previous approach)
    // looked messy near the end — the wider 5-tab expanded row visibly
    // overflowed as the panel narrowed, then snapped to the collapsed row
    // at the very end. Swapping up-front lets the collapsed layout sit
    // neatly inside the shrinking container instead.
    clearAnimTimer();
    setAnimatingWidth(true);
    setRenderExpanded(false);
    setIsExpanded(false);
    setActiveTab((t) => mapTabToCollapsed(t));

    animTimerRef.current = window.setTimeout(() => {
      animTimerRef.current = null;
      setAnimatingWidth(false);
    }, PANEL_TRANSITION_MS);

    if (onCollapse) {
      clearNavTimer();
      navTimerRef.current = window.setTimeout(() => {
        navTimerRef.current = null;
        onCollapse();
      }, PANEL_TRANSITION_MS);
    }
  }, [onCollapse, clearAnimTimer, clearNavTimer]);

  useEffect(() => () => clearNavTimer(), [clearNavTimer]);

  const { composeEmail, openChat } = useMemberContactActions(onClose, member);

  const isPending = member?.status === 'PENDING';
  const isOwner = member?.role === 'OWNER';

  // Settings-specific React Query hooks — disabled when not in settings context
  const isSettings = context === 'settings';
  const { isPersonal } = usePersonalWorkspace();
  const { data: memberAppsData } = useMemberApps(member?.id || '', isOpen && !!member && isSettings);
  const { data: memberPermsData } = useMemberPermissions(member?.id || '', isOpen && !!member && isSettings);
  const { data: workspaceRolesData } = useWorkspaceRoles(isOpen && isSettings);
  const updateMemberMutation = useUpdateMember();
  const updateRoleMutation = useUpdateMemberRole();
  const toggleAppMutation = useToggleMemberApp();

  const memberApps = isSettings ? ((memberAppsData?.data as MemberAppAssignment[]) ?? []) : [];
  const workspaceRoles = workspaceRolesData?.data ?? NO_ROLES;
  const updatingRole = isSettings ? updateRoleMutation.isPending : false;
  const rolePermissions = memberPermsData?.data?.rolePermissions ?? [];
  const memberOverrides = memberPermsData?.data?.memberOverrides ?? [];

  // Sync local role when member data updates
  useEffect(() => {
    if (member) {
      setLocalRole(memberRoleValue(member, workspaceRoles));
    }
  }, [member, workspaceRoles]);

  // Reset expanded state only when switching to a different member
  const memberIdRef = useRef(member?.id);
  useEffect(() => {
    if (member?.id !== memberIdRef.current) {
      setIsExpanded(false);
      memberIdRef.current = member?.id;
    }
  }, [member?.id]);

  // Close WeldAgent when panel opens
  useEffect(() => {
    if (isOpen) {
      window.dispatchEvent(new CustomEvent('close-weldagent'));
    }
  }, [isOpen]);

  // Notify layout of panel open/close so content width adjusts.
  //
  // We deliberately report a fixed `widthNum` (the collapsed width) regardless
  // of `isExpanded`. The page layout listens to this event to decide how much
  // space to reserve next to the panel. If we toggled the reported width
  // between `widthNum` (collapsed) and `0` (expanded), every maximize/minimize
  // would yank the page content sideways at the same time as the panel was
  // animating its own width — which the user reads as the "page going all
  // directions". Keeping the reservation constant means the page underneath
  // stays put; the expanded panel just overlays more of it on top.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('member-detail-panel', {
      detail: { isOpen, width: widthNum },
    }));
    return () => {
      window.dispatchEvent(new CustomEvent('member-detail-panel', {
        detail: { isOpen: false, width: 0 },
      }));
    };
  }, [isOpen, widthNum]);

  // Close panel when WeldAgent opens
  useEffect(() => {
    const handler = () => onClose();
    window.addEventListener('close-detail-panels', handler);
    return () => window.removeEventListener('close-detail-panels', handler);
  }, [onClose]);

  // Animation key — used as the React `key` on the outer panel element so the
  // entrance slide-in re-plays whenever the panel newly opens or switches to a
  // different member. Critically, this does NOT depend on `isExpanded`: a
  // maximize/minimize click must not bump the key, otherwise the element
  // remounts and the slide-in plays again on top of the width animation
  // (which the user perceives as the panel disappearing and reappearing).
  const [animationKey, setAnimationKey] = useState(0);
  const prevMemberIdRef = useRef<string | null>(null);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !prevOpenRef.current) {
      setAnimationKey((k) => k + 1);
    }
    if (isOpen && member?.id && member.id !== prevMemberIdRef.current && prevMemberIdRef.current !== null) {
      setAnimationKey((k) => k + 1);
    }
    prevOpenRef.current = isOpen;
    prevMemberIdRef.current = member?.id ?? null;
  }, [isOpen, member?.id]);

  const handleResendInvite = async () => {
    if (!member || context !== 'settings') return;
    try {
      const client = await getClient();
      // app-api POST /api/team-members/:id/resend-invite (was api-worker
      // /settings/members/:id/resend-invite). Failures throw.
      await client.post<{ data: { success: boolean } }>(
        `/team-members/${member.id}/resend-invite`,
        {}
      );
      toast.success(t('projects.memberDetails.toasts.invitationResent', { email: member.email }));
    } catch {
      toast.error(t('projects.memberDetails.toasts.failedResendInvitation'));
    }
  };

  const handleRoleChange = async (newRole: string) => {
    if (!member || isOwner) return;

    if (context === 'projects' && onRoleChange) {
      try {
        await onRoleChange(member.id, newRole);
        setLocalRole(newRole);
      } catch {
        toast.error(t('projects.memberDetails.toasts.failedUpdateRole'));
      }
      return;
    }

    // Settings context — system roles are sent as `role`, custom roles as `roleId`.
    // We dispatch by checking the loaded workspace-role list: if the picked
    // value matches a non-system role's id, it's custom.
    const matchedRole = workspaceRoles.find((r) => r.id === newRole);
    const data =
      matchedRole && !matchedRole.isSystemRole
        ? { roleId: newRole }
        : { role: newRole };
    try {
      const result = await updateRoleMutation.mutateAsync({
        id: member.id,
        data,
      });
      if (result.success) {
        setLocalRole(newRole);
        toast.success(t('projects.memberDetails.toasts.memberRoleUpdated'));
        onMemberUpdated();
      } else {
        toast.error(t('projects.memberDetails.toasts.failedUpdateRole'));
      }
    } catch {
      toast.error(t('projects.memberDetails.toasts.failedUpdateRole'));
    }
  };

  const handleAppToggle = async (appCode: string, currentlyAssigned: boolean) => {
    if (!member || context !== 'settings') return;
    setUpdatingApps((prev) => ({ ...prev, [appCode]: true }));
    try {
      const result = await toggleAppMutation.mutateAsync({
        id: member.id,
        appCode,
        enabled: !currentlyAssigned,
      });
      if (result.success) {
        toast.success(!currentlyAssigned ? t('projects.memberDetails.toasts.appEnabled') : t('projects.memberDetails.toasts.appDisabled'));
      } else {
        toast.error(t('projects.memberDetails.toasts.failedUpdateAppAccess'));
      }
    } catch {
      toast.error(t('projects.memberDetails.toasts.failedUpdateAppAccess'));
    } finally {
      setUpdatingApps((prev) => ({ ...prev, [appCode]: false }));
    }
  };

  if (!isOpen || !member) {
    // When skipAnimation is set and panel should be open, render invisible placeholder
    // to reserve space and prevent layout shift when data loads
    if (skipAnimation && isOpen && !member) {
      return (
        <div
          className="fixed bg-background z-50 flex flex-col border-l border-border inset-0 md:inset-auto md:right-0 md:top-[var(--app-header-height,60px)] md:bottom-0"
          style={{ width }}
        />
      );
    }
    return null;
  }

  const memberAsCustomer = {
    type: 'b2b' as const,
    companyName: member.name || t('projects.memberDetails.unknown'),
    name: member.name || t('projects.memberDetails.unknown'),
    firstName: member.name?.split(' ')[0] || '',
    lastName: member.name?.split(' ').slice(1).join(' ') || '',
    email: member.email,
    phone: '',
    description: '',
    website: '',
    tags: [],
    industry: '',
    billingAddress: {},
    createdAt: member.joinedAt,
    id: member.id,
  };

  const panelContent = (
    <>
      {renderExpanded ? (
        <ExpandedMemberContent
          member={member}
          memberAsCustomer={memberAsCustomer}
          isPending={isPending}
          isOwner={isOwner}
          localRole={localRole}
          updatingRole={updatingRole}
          canManageMembers={canManageMembers}
          memberApps={memberApps}
          updatingApps={updatingApps}
          rolePermissions={rolePermissions}
          memberOverrides={memberOverrides}
          updateMemberMutation={updateMemberMutation}
          activeTab={activeTab}
          context={context}
          workspaceRoles={workspaceRoles}
          onTabChange={(id) => setActiveTab(id as MemberTab)}
          onClose={onClose}
          onToggleExpand={handleMinimize}
          onResendInvite={handleResendInvite}
          onRemoveMember={onRemoveMember}
          onRoleChange={handleRoleChange}
          onAppToggle={handleAppToggle}
          onMemberUpdated={onMemberUpdated}
          onComposeEmail={composeEmail}
          onOpenChat={openChat}
          chatPanelOpen={chatPanelOpen}
          onToggleChatPanel={toggleChatPanel}
          chatPanelWidth={chatPanelWidth}
          onChatResizePointerDown={handleChatResizePointerDown}
        />
      ) : (
        <>
          {/* Header — avatar + presence, name + local time, action icons.
              Height matches the expanded header (h-[53px]) so the row doesn't
              shift vertically when toggling maximize/minimize. */}
          <div className="group/header flex items-center justify-between h-[53px] px-3 md:px-4 flex-shrink-0">
            <MemberHeaderIdentity member={member} />

            <div className="flex items-center gap-0.5 md:gap-1 flex-shrink-0">
              <MemberCallButtons member={member} />

              {composeEmail && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="p-1.5 hover:bg-muted rounded-md transition-colors"
                  title={t('projects.memberDetails.composeEmail')}
                  onClick={() => composeEmail(member.email)}
                >
                  <Mail className="h-4 w-4 text-gray-500" />
                </Button>
              )}

              {member.userId && openChat && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="p-1.5 hover:bg-muted rounded-md transition-colors"
                  title={t('projects.memberDetails.openChat')}
                  onClick={() => openChat(member.userId!)}
                >
                  <MessagesSquare className="h-4 w-4 text-gray-500" />
                </Button>
              )}

              <Button
                variant="ghost"
                size="icon"
                className="p-1.5 hover:bg-muted rounded-md transition-colors"
                onClick={handleMaximize}
                title={t('projects.memberDetails.expand')}
              >
                <Maximize className="h-4 w-4 text-gray-500" />
              </Button>

              <Button
                variant="ghost"
                size="icon"
                className="p-1.5 hover:bg-muted rounded-md transition-colors"
                onClick={onClose}
                title={t('projects.memberDetails.close')}
              >
                {closeIcon || <X className="h-4 w-4 text-gray-500" />}
              </Button>
            </div>
          </div>

          {/* Tabs + Content area */}
          {(() => {
            const allTabs = buildCollapsedTabs({
              t,
              hideMessages,
              canViewActivity: viewerIsWorkspaceAdmin,
              showPermissions: isSettings && !isPersonal,
            });
            const visibleTabs = allTabs.filter((tab) => isCollapsedTabVisible(tab.id));
            const fallbackTab = (visibleTabs[0]?.id ?? 'profile') as MemberTab;
            let effectiveActive: MemberTab = fallbackTab;
            if (visibleTabs.some((tab) => tab.id === activeTab)) {
              effectiveActive = hideMessages && activeTab === 'messages' ? 'profile' : activeTab;
            }
            return (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="relative z-10">
                  <PageTabs
                    tabs={visibleTabs}
                    activeTab={effectiveActive}
                    onTabChange={(id) => setActiveTab(id as MemberTab)}
                    innerClassName="px-4 pt-1"
                    className="group/tabs-header"
                  >
                    <div className="ml-auto flex items-center pl-2 flex-shrink-0 self-center -translate-y-[4px] opacity-0 group-hover/tabs-header:opacity-100 transition-opacity">
                      <DrawerFieldSettings
                        fields={collapsedTabFields.filter((f) => allTabs.some((tab) => tab.id === f.id))}
                        fieldVisibility={collapsedTabVisibility}
                        onToggle={toggleCollapsedTab}
                        onReset={resetCollapsedTabs}
                        label={t('projects.memberDetails.visibleTabs')}
                        maxVisible={3}
                      />
                    </div>
                  </PageTabs>
                </div>

                {effectiveActive === 'permissions' && isSettings ? (
                  <div className="flex-1 min-h-0 overflow-y-auto">
                    <PermissionsContent
                      member={member}
                      isOwner={isOwner}
                      localRole={localRole}
                      updatingRole={updatingRole}
                      canManageMembers={canManageMembers}
                      memberApps={memberApps}
                      updatingApps={updatingApps}
                      rolePermissions={rolePermissions}
                      memberOverrides={memberOverrides}
                      updateMemberMutation={updateMemberMutation}
                      context={context}
                      workspaceRoles={workspaceRoles}
                      onRoleChange={handleRoleChange}
                      onAppToggle={handleAppToggle}
                      onMemberUpdated={onMemberUpdated}
                    />
                  </div>
                ) : (
                  <CollapsedTabContent
                    tab={effectiveActive}
                    member={member}
                    hideMessages={hideMessages}
                    canViewActivity={viewerIsWorkspaceAdmin}
                  />
                )}
              </div>
            );
          })()}
        </>
      )}
    </>
  );

  if (renderContentOnly) return panelContent;

  return (
    <div
      key={skipAnimation ? 'static' : animationKey}
      className={getPanelClassName({ isExpanded, animatingWidth, skipAnimation })}
      style={getPanelStyle({ isExpanded, animatingWidth, width, transition: `width ${PANEL_TRANSITION_MS}ms ${PANEL_EASING}` })}
    >
      {panelContent}
    </div>
  );
}

function getPanelClassName({
  isExpanded,
  animatingWidth,
  skipAnimation,
}: {
  isExpanded: boolean;
  animatingWidth: boolean;
  skipAnimation?: boolean;
}): string {
  return cn(
    'fixed bg-background z-50 flex flex-col',
    !isExpanded && 'border-l border-border',
    'inset-0',
    'md:inset-auto md:right-0 md:top-[var(--app-header-height,60px)] md:bottom-0',
    // While the width is animating, clip any content that would otherwise
    // bleed past the shrinking/growing panel edge. Lifted again at rest so
    // popovers, dropdowns and tooltips that anchor to the panel edge don't
    // get clipped in steady state.
    animatingWidth && 'overflow-hidden',
    // Mount-time entrance only. We deliberately do NOT toggle this class
    // based on `animatingWidth` — toggling it off and back on while the
    // element stays mounted causes the CSS animation to *replay* (slide in
    // from translateX(100%) and fade from 50% opacity), which on a
    // maximize/minimize click reads as the panel disappearing and then
    // reappearing. The `key` on this element (animationKey) is what
    // controls when the entrance should play; once the element has
    // mounted, this class is inert.
    !skipAnimation && 'animate-in slide-in-from-right fade-in-50 duration-300',
  );
}

function getPanelStyle({
  isExpanded,
  animatingWidth,
  width,
  transition,
}: {
  isExpanded: boolean;
  animatingWidth: boolean;
  width: string;
  transition: string;
}): React.CSSProperties {
  return {
    width: isExpanded ? 'calc(100% - 64px - 16rem)' : width,
    transition: animatingWidth ? transition : undefined,
    willChange: animatingWidth ? 'width' : undefined,
  };
}

/* ─── Expanded Panel Content ──────────────────────────────────────────── */

function ExpandedMemberContent({
  member,
  memberAsCustomer,
  isPending,
  isOwner,
  localRole,
  updatingRole,
  canManageMembers,
  memberApps,
  updatingApps,
  rolePermissions,
  memberOverrides,
  updateMemberMutation,
  activeTab,
  context,
  workspaceRoles,
  onTabChange,
  onClose,
  onToggleExpand,
  onRoleChange,
  onAppToggle,
  onMemberUpdated,
  onComposeEmail,
  onOpenChat,
  chatPanelOpen,
  onToggleChatPanel,
  chatPanelWidth,
  onChatResizePointerDown,
}: Readonly<{
  member: TeamMemberDetail;
  memberAsCustomer: unknown;
  isPending: boolean;
  isOwner: boolean;
  localRole: string;
  updatingRole: boolean;
  canManageMembers: boolean;
  memberApps: MemberAppAssignment[];
  updatingApps: Record<string, boolean>;
  rolePermissions: string[];
  memberOverrides: string[];
  updateMemberMutation: ReturnType<typeof useUpdateMember>;
  activeTab: MemberTab;
  context: 'settings' | 'projects';
  workspaceRoles: WorkspaceRoleOption[];
  onTabChange: (id: string) => void;
  onClose: () => void;
  onToggleExpand: () => void;
  onResendInvite: () => void;
  onRemoveMember: (memberId: string) => void;
  onRoleChange: (role: string) => void;
  onAppToggle: (appCode: string, currentlyAssigned: boolean) => void;
  onMemberUpdated: () => void;
  onComposeEmail?: (email: string) => void;
  onOpenChat?: (userId: string) => void;
  chatPanelOpen: boolean;
  onToggleChatPanel: () => void;
  chatPanelWidth: number;
  onChatResizePointerDown: (e: React.PointerEvent) => void;
}>) {
  const { isPersonal } = usePersonalWorkspace();
  const t = useTranslations();
  return (
    <>
      {/* Expanded Header */}
      <div className="flex flex-col bg-background">
        <div className="flex items-center justify-between h-[53px] px-4">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <MemberAvatar
                userId={member.userId ?? member.id}
                name={member.name}
                email={member.email}
                picture={member.avatar}
                className="w-7 h-7 flex-shrink-0"
                fallbackClassName="bg-purple-100 dark:bg-purple-900"
                fallback={<User className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />}
              />
              <span className="text-[17px] font-semibold text-foreground truncate max-w-[200px] translate-y-[0.5px]">
                {member.name || t('projects.memberDetails.unknown')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-0.5 md:gap-1">
            <MemberCallButtons member={member} />

            {onComposeEmail && (
              <Button
                variant="ghost"
                size="icon"
                className="p-1.5 hover:bg-muted rounded-md transition-colors"
                title={t('projects.memberDetails.composeEmail')}
                onClick={() => onComposeEmail(member.email)}
              >
                <Mail className="h-4 w-4 text-gray-500" />
              </Button>
            )}

            {member.userId && onOpenChat && (
              <Button
                variant="ghost"
                size="icon"
                className="p-1.5 hover:bg-muted rounded-md transition-colors"
                title={t('projects.memberDetails.openChat')}
                onClick={() => onOpenChat?.(member.userId!)}
              >
                <MessagesSquare className="h-4 w-4 text-gray-500" />
              </Button>
            )}

            <Button
              variant="ghost"
              size="icon"
              className="p-1.5 hover:bg-muted rounded-md transition-colors"
              onClick={onToggleExpand}
              title={t('projects.memberDetails.minimize')}
            >
              <Minimize className="h-4 w-4 text-gray-500" />
            </Button>

            <Button
              variant="ghost"
              size="icon"
              className="p-1.5 hover:bg-muted rounded-md transition-colors"
              onClick={onClose}
              title={t('projects.memberDetails.close')}
            >
              <X className="h-4 w-4 text-gray-500" />
            </Button>
          </div>
        </div>
      </div>

      {/* Main Layout with Tabs + Content + Sidebar */}
      {/* Tabs (full width, above content + chat) */}
      <div className="relative z-10">
        <PageTabs
          tabs={getExpandedTabItems(t).filter((tab) => !isPersonal || !BUSINESS_TABS.has(tab.id))}
          activeTab={activeTab}
          onTabChange={onTabChange}
          innerClassName="px-4 pt-1"
        />
        <div className="absolute top-0 right-0 h-full flex items-center pr-2 md:pr-3">
          {onOpenChat && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggleChatPanel}
            aria-label={chatPanelOpen ? t('projects.memberDetails.closeChat') : t('projects.memberDetails.openChat')}
            title={chatPanelOpen ? t('projects.memberDetails.closeChat') : t('projects.memberDetails.openChat')}
            className="h-7 w-7 text-muted-foreground hover:text-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
          >
            {chatPanelOpen ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelRightOpen className="h-4 w-4" />
            )}
          </Button>
          )}
        </div>
      </div>

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Section — active tab content */}
        <div className="flex-1 flex flex-col min-h-0 min-w-0">
          <div className="flex-1 overflow-y-auto overflow-x-hidden customer-detail-scroll">
            {activeTab === 'overview' && (
              <div className="px-4 py-10">
                <div className="w-[848px] max-w-full mx-auto">
                  <ExpandedOverviewContent member={member} />
                </div>
              </div>
            )}
            {activeTab === 'common' && (
              <div className="px-4 py-10">
                <div className="w-[848px] max-w-full mx-auto">
                  <ExpandedCommonContent userId={member.userId ?? null} />
                </div>
              </div>
            )}
            {activeTab === 'working-hours' && canManageMembers && (
              <MemberWorkingHoursContent memberId={member.id} />
            )}
            {activeTab === 'activity' && (
              <div className="px-4 py-10">
                <div className="w-[848px] max-w-full mx-auto">
                  <ActivitySection
                    customer={memberAsCustomer as Customer}
                    activities={[
                      {
                        id: `${member.id}-created`,
                        type: 'customer_created',
                        subject: isPending ? t('projects.memberDetails.activity.invitationSent') : t('projects.memberDetails.activity.joinedWorkspace'),
                        assignedToId: '',
                        status: 'completed',
                        createdAt: typeof member.joinedAt === 'string' ? member.joinedAt : new Date(member.joinedAt).toISOString(),
                        updatedAt: typeof member.joinedAt === 'string' ? member.joinedAt : new Date(member.joinedAt).toISOString(),
                      },
                    ]}
                    totalCount={1}
                  />
                </div>
              </div>
            )}
            {activeTab === 'permissions' && (
              <PermissionsContent
                member={member}
                isOwner={isOwner}
                localRole={localRole}
                updatingRole={updatingRole}
                canManageMembers={canManageMembers}
                memberApps={memberApps}
                updatingApps={updatingApps}
                rolePermissions={rolePermissions}
                memberOverrides={memberOverrides}
                updateMemberMutation={updateMemberMutation}
                context={context}
                workspaceRoles={workspaceRoles}
                onRoleChange={onRoleChange}
                onAppToggle={onAppToggle}
                onMemberUpdated={onMemberUpdated}
              />
            )}
          </div>
        </div>

        {/* Right Sidebar — chat only, sits below the full-width tabs row */}
        {chatPanelOpen && onOpenChat && (
          <div
            className="relative flex-shrink-0 bg-background flex flex-col border-l border-border overflow-hidden"
            style={{ width: chatPanelWidth }}
          >
            {/* Resize handle on the left edge — drag to resize */}
            <div
              className="absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize z-10 group touch-none"
              onPointerDown={onChatResizePointerDown}
            >
              <div className="absolute inset-y-0 -left-1 -right-1 flex items-center justify-center">
                <div className="h-6 w-1 rounded-full bg-transparent group-hover:bg-gray-300 dark:group-hover:bg-accent transition-colors" />
              </div>
            </div>
            {member.userId ? (
              <EmbeddedDmChat targetUserId={member.userId} />
            ) : (
              <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
                {t('projects.memberDetails.noUserIdDm')}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/* ─── Expanded Common Content ─────────────────────────────────────────── */

function ExpandedCommonContent({ userId }: Readonly<{ userId: string | null }>) {
  const t = useTranslations();
  const { userId: viewerUserId } = useAuth();
  if (!userId) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
        {t('projects.memberDetails.noUserId')}
      </div>
    );
  }
  const isSelf = !!viewerUserId && viewerUserId === userId;
  return <MemberCommonTab userId={userId} isSelf={isSelf} />;
}

/* ─── Expanded Details Content ────────────────────────────────────────── */

function ExpandedOverviewContent({
  member,
}: Readonly<{
  member: TeamMemberDetail;
}>) {
  // Render the same Details content the collapsed panel shows, so toggling
  // maximize/minimize doesn't switch the user between two visually different
  // representations of the same tab.
  const t = useTranslations();
  const profileQuery = useMemberProfile(member.userId || undefined);

  if (profileQuery.isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{t('projects.memberDetails.loading')}</span>
      </div>
    );
  }

  if (!profileQuery.data) {
    return (
      <div className="flex-1 flex items-center justify-center py-12 text-sm text-muted-foreground">
        {t('projects.memberDetails.memberNotFound')}
      </div>
    );
  }

  return <MemberOverviewTab profile={profileQuery.data} />;
}

/* ─── Permissions Tab Content ─────────────────────────────────────────── */

const ROLE_CARDS: {
  value: string;
  labelKey: 'admin' | 'member' | 'viewer';
  icon: React.ElementType;
  color: string;
}[] = [
  {
    value: 'ADMIN',
    labelKey: 'admin',
    icon: ShieldCheck,
    color: 'text-blue-600 dark:text-blue-400',
  },
  {
    value: 'MEMBER',
    labelKey: 'member',
    icon: User,
    color: 'text-green-600 dark:text-green-400',
  },
  {
    value: 'VIEWER',
    labelKey: 'viewer',
    icon: Eye,
    color: 'text-gray-600 dark:text-muted-foreground',
  },
];

/**
 * Render an app's logo from the canonical APP_REGISTRY. Uses the theme-correct
 * variant when a logo image exists, otherwise falls back to the registered
 * Lucide icon. Sized to fit in a 28x28 cell.
 */
function MemberAppLogo({ appCode, alt }: Readonly<{ appCode: string; alt: string }>) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const assets = APP_REGISTRY[appCode];
  const logo = assets?.logo;
  let src: string | undefined;
  if (logo) {
    src = isDark ? logo.iconDark : logo.iconLight;
  }

  if (src) {
    return (
      <img
        src={src}
        alt={alt}
        className={cn('object-contain', logo?.iconClassName || 'h-5 w-5')}
      />
    );
  }

  const FallbackIcon = assets?.lucideIcon ?? PackageIcon;
  return <FallbackIcon className="h-5 w-5 text-muted-foreground" />;
}

interface WorkspaceRoleOption {
  id: string;
  name: string;
  description?: string;
  isSystemRole: boolean;
  memberCount: number;
}

const NO_KEYS: string[] = [];
const NO_ROLES: WorkspaceRoleOption[] = [];

function PermissionsContent({
  member,
  isOwner,
  localRole,
  updatingRole,
  canManageMembers,
  memberApps,
  updatingApps,
  rolePermissions,
  memberOverrides,
  updateMemberMutation,
  context,
  workspaceRoles,
  onRoleChange,
  onAppToggle,
  onMemberUpdated,
}: Readonly<{
  member: TeamMemberDetail;
  isOwner: boolean;
  localRole: string;
  updatingRole: boolean;
  canManageMembers: boolean;
  memberApps: MemberAppAssignment[];
  updatingApps: Record<string, boolean>;
  rolePermissions: string[];
  memberOverrides: string[];
  updateMemberMutation: ReturnType<typeof useUpdateMember>;
  context: 'settings' | 'projects';
  workspaceRoles: WorkspaceRoleOption[];
  onRoleChange: (role: string) => void;
  onAppToggle: (appCode: string, currentlyAssigned: boolean) => void;
  onMemberUpdated: () => void;
}>) {
  const t = useTranslations();
  const activeRole = isOwner ? 'OWNER' : localRole;
  // The role's own name, as the picker above shows it.
  const activeCard = ROLE_CARDS.find((r) => r.value === activeRole);
  const activeRoleLabel = activeCard
    ? t(`projects.memberDetails.roles.${activeCard.labelKey}.label`)
    : (workspaceRoles.find((r) => r.id === activeRole)?.name ?? getRoleLabel(activeRole));
  // Denies and the role's effective grants (system tiers included) come from
  // the same cached breakdown the panel already loaded.
  const { data: memberPermsData } = useMemberPermissions(member.id, context === 'settings');
  const memberDenies = memberPermsData?.data?.memberDenies ?? NO_KEYS;
  const inheritedPermissions = memberPermsData?.data?.inheritedPermissions ?? rolePermissions;
  const installedAppCodes = memberApps.map((app) => app.appCode);
  const hasAllAppAccess = activeRole === 'OWNER' || activeRole === 'ADMIN';

  const handleSaveOverrides = async (permissions: string[], permissionDenies: string[]) => {
    try {
      const result = await updateMemberMutation.mutateAsync({
        id: member.id,
        data: { permissions, permissionDenies },
      });
      if (result.success) {
        toast.success(t('sweep.settings.appPermissions.saved'));
        onMemberUpdated();
        return true;
      }
    } catch {
      // fall through to the error toast
    }
    toast.error(t('sweep.settings.appPermissions.saveFailed'));
    return false;
  };

  // An EMPLOYEE member has no role, app assignments or overrides to edit:
  // their access is the fixed My HR + WeldChat set (server-enforced).
  if (context === 'settings' && member.memberType === 'EMPLOYEE') {
    return (
      <div className="px-4 py-10">
        <div className="w-[848px] max-w-full mx-auto rounded-lg border border-border p-4">
          <h3 className="text-sm font-medium text-foreground">{t('sweep.settings.team.employeeAccess.title')}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t('sweep.settings.team.employeeAccess.description')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 py-10 space-y-10">
      {/* Workspace Role */}
      <div className="w-[848px] max-w-full mx-auto">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-medium text-foreground">
            {context === 'projects' ? t('projects.memberDetails.projectRole') : t('projects.memberDetails.workspaceRole')}
          </h3>
          {updatingRole && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        </div>

        {canManageMembers && !isOwner ? (
          <Select value={localRole} onValueChange={onRoleChange} disabled={updatingRole}>
            <SelectTrigger className="w-44 h-9 text-sm">
              {updatingRole ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <span className="truncate">
                  {(() => {
                    const card = ROLE_CARDS.find((r) => r.value === localRole);
                    if (card) return t(`projects.memberDetails.roles.${card.labelKey}.label`);
                    const custom = workspaceRoles.find((r) => r.id === localRole);
                    return custom?.name ?? getRoleLabel(localRole);
                  })()}
                </span>
              )}
            </SelectTrigger>
            <SelectContent className="w-[var(--radix-select-trigger-width)] min-w-[var(--radix-select-trigger-width)]">
              {ROLE_CARDS.map((role) => (
                <SelectItem key={role.value} value={role.value} className="data-[state=checked]:bg-muted">
                  <span>{t(`projects.memberDetails.roles.${role.labelKey}.label`)}</span>
                </SelectItem>
              ))}
              {workspaceRoles
                .filter((r) => !r.isSystemRole)
                .map((role) => (
                  <SelectItem key={role.id} value={role.id} className="data-[state=checked]:bg-muted">
                    <span>{role.name}</span>
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        ) : (
          <div className={cn(
            'flex items-center gap-3 p-3 rounded-lg border',
            isOwner ? 'border-purple-200 dark:border-purple-800 bg-purple-50/50 dark:bg-purple-950/20' : 'border-border',
          )}>
            <div className={cn('w-8 h-8 rounded-md flex items-center justify-center', isOwner ? 'bg-purple-500/10' : 'bg-muted')}>
              {isOwner ? (
                <Crown className="h-4 w-4 text-purple-600 dark:text-purple-400" />
              ) : (
                (() => {
                  const card = ROLE_CARDS.find(r => r.value === activeRole);
                  if (card) {
                    const Icon = card.icon;
                    return <Icon className={cn('h-4 w-4', card.color)} />;
                  }
                  // Custom role fallback — no preset icon, use Shield.
                  return <Shield className="h-4 w-4 text-muted-foreground" />;
                })()
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-foreground">
                {(() => {
                  if (isOwner) return t('projects.memberDetails.roles.owner.label');
                  const card = ROLE_CARDS.find(r => r.value === activeRole);
                  if (card) return t(`projects.memberDetails.roles.${card.labelKey}.label`);
                  const custom = workspaceRoles.find((r) => r.id === activeRole);
                  return custom?.name ?? getRoleLabel(activeRole);
                })()}
              </p>
              <p className="text-xs text-muted-foreground">
                {(() => {
                  if (isOwner) return t('projects.memberDetails.roles.owner.description');
                  const card = ROLE_CARDS.find(r => r.value === activeRole);
                  if (card) return t(`projects.memberDetails.roles.${card.labelKey}.description`);
                  const custom = workspaceRoles.find((r) => r.id === activeRole);
                  return custom?.description ?? t('projects.memberDetails.roles.customRole');
                })()}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* App Access — settings only */}
      {context === 'settings' && (
        <div className="w-[848px] max-w-full mx-auto border-t border-border/70 pt-10">
          <h3 className="text-sm font-medium text-foreground mb-3">{t('projects.memberDetails.appAccess')}</h3>

          {hasAllAppAccess && (
            <>
              <p className="text-xs text-muted-foreground mb-3">
                {t('projects.memberDetails.appAccessOwnersAdmins')}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {memberApps.map((app) => (
                  <div
                    key={app.appCode}
                    className="flex items-center gap-2.5 p-2.5 rounded-lg border border-border bg-card"
                  >
                    <div className="w-7 h-7 flex items-center justify-center flex-shrink-0">
                      <MemberAppLogo appCode={app.appCode} alt={app.appName} />
                    </div>
                    <p className="text-sm font-medium flex-1 min-w-0 truncate text-foreground">
                      {app.appName}
                    </p>
                    <div className="flex items-center gap-1.5 flex-shrink-0 ml-auto">
                      <Switch
                        className="shrink-0"
                        checked={true}
                        disabled={true}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          {!hasAllAppAccess && memberApps.length === 0 && (
            <p className="text-xs text-muted-foreground">{t('projects.memberDetails.noAppsAvailable')}</p>
          )}
          {!hasAllAppAccess && memberApps.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {memberApps.map((app) => {
                return (
                  <div
                    key={app.appCode}
                    className="flex items-center gap-2.5 p-2.5 rounded-lg border border-border bg-card transition-all"
                  >
                    <div className="w-7 h-7 flex items-center justify-center flex-shrink-0">
                      <MemberAppLogo appCode={app.appCode} alt={app.appName} />
                    </div>
                    <p className="text-sm font-medium flex-1 min-w-0 truncate text-foreground">
                      {app.appName}
                    </p>
                    {canManageMembers ? (
                      <div className="flex items-center gap-1.5 flex-shrink-0 ml-auto">
                        {updatingApps[app.appCode] && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                        )}
                        <Switch
                          className="shrink-0"
                          checked={app.isAssigned}
                          onCheckedChange={() => onAppToggle(app.appCode, app.isAssigned)}
                          disabled={updatingApps[app.appCode]}
                        />
                      </div>
                    ) : (
                      <span className={cn('text-[11px] font-medium flex-shrink-0', app.isAssigned ? 'text-green-600' : 'text-muted-foreground')}>
                        {app.isAssigned ? t('projects.memberDetails.on') : t('projects.memberDetails.off')}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Per-app permission overrides — settings only */}
      {context === 'settings' && !isOwner && (
        <div className="w-[848px] max-w-full mx-auto border-t border-border/70 pt-10">
          <MemberAppPermissions
            inheritedPermissions={inheritedPermissions}
            memberOverrides={memberOverrides}
            memberDenies={memberDenies}
            installedAppCodes={installedAppCodes}
            roleLabel={activeRoleLabel}
            canManage={canManageMembers}
            onSave={handleSaveOverrides}
          />
        </div>
      )}
    </div>
  );
}

/* ─── Collapsed Header Additions ───────────────────────────────────── */

function MemberHeaderIdentity({ member }: Readonly<{ member: TeamMemberDetail }>) {
  const t = useTranslations();
  const { getStatus } = usePresence();
  const profileQuery = useMemberProfile(member.userId || undefined);

  const presence = getStatus(member.userId ?? '');
  const status = (presence?.status ?? 'offline') as PresenceStatus;

  const title = profileQuery.data?.title ?? null;

  return (
    <div className="flex items-center gap-2 min-w-0 flex-1">
      {/* Avatar treatment matches PersonAvatar in the WeldCRM person panel:
          h-7 w-7 rounded-lg with a border, and a muted initial as the fallback
          rather than a tinted generic user glyph. */}
      <div className="relative flex-shrink-0">
        <MemberAvatar
          userId={member.userId ?? member.id}
          name={member.name}
          email={member.email}
          picture={member.avatar}
          className="h-7 w-7 border border-border"
          fallbackClassName="bg-muted text-[12px] font-medium"
        />
        {member.userId && (
          <StatusDot
            status={status}
            size="lg"
            className="!h-[11px] !w-[11px] absolute -bottom-0.5 -right-0.5 border-background"
          />
        )}
      </div>
      <div className="flex flex-col min-w-0 leading-tight">
        <h1 className="text-[15px] font-medium text-foreground truncate max-w-[200px]">
          {member.name || t('projects.memberDetails.unknown')}
        </h1>
        {title && (
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground truncate max-w-[220px]">
            <span className="truncate">{title}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function MemberCallButtons({ member }: Readonly<{ member: Pick<TeamMemberDetail, 'userId' | 'status'> }>) {
  const t = useTranslations();
  // A call runs in the DM, and there is none with someone who hasn't accepted
  // their invitation: resolving it would only get chat-api's 409.
  const userId = isPendingInvitee(member) ? null : member.userId;
  const dmQuery = useDmByUser(userId ?? '');
  const { startCall } = useWeldChatCall();
  const dmChannelId: string | undefined = dmQuery.data?.data?.id;

  // Edition flags (4.F3): calls are WeldChat's, and need its call feature.
  if (!userId || !isModuleOffered('chat') || !isFeatureAvailable('chat-calls')) return null;

  const handleCall = async (kind: 'voice' | 'video') => {
    if (!dmChannelId) {
      toast.error(t('projects.memberDetails.toasts.noDmChannel'));
      return;
    }
    // Already in a call or meeting: starting another asks to switch first.
    try {
      await startCall(dmChannelId, kind);
    } catch (err) {
      toast.error(t('projects.memberDetails.toasts.failedStartCall'));
      console.error(err);
    }
  };

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="p-1.5 hover:bg-muted rounded-md transition-colors disabled:opacity-50"
        title={t('projects.memberDetails.voiceCall')}
        onClick={() => handleCall('voice')}
        disabled={!dmChannelId}
      >
        <Phone className="h-4 w-4 text-gray-500" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="p-1.5 hover:bg-muted rounded-md transition-colors disabled:opacity-50"
        title={t('projects.memberDetails.videoCall')}
        onClick={() => handleCall('video')}
        disabled={!dmChannelId}
      >
        <Video className="h-[19px] w-[19px] text-gray-500" strokeWidth={1.75} />
      </Button>
    </>
  );
}

/* ─── Collapsed Tab Content Router ────────────────────────────────── */

function buildCollapsedTabs({
  t, hideMessages, canViewActivity, showPermissions,
}: { t: Translate; hideMessages?: boolean; canViewActivity: boolean; showPermissions?: boolean }): PageTab[] {
  const baseTabItems = getBaseTabItems(t);
  const tabs = hideMessages ? baseTabItems.filter((tab) => tab.id !== 'messages') : [...baseTabItems];
  if (canViewActivity) tabs.push(getActivityTabItem(t));
  if (showPermissions) tabs.push({ id: 'permissions', label: t('projects.memberDetails.tabs.permissions'), icon: Shield });
  return tabs;
}

function CollapsedTabContent({
  tab, member, hideMessages, canViewActivity,
}: Readonly<{
  tab: MemberTab;
  member: TeamMemberDetail;
  hideMessages?: boolean;
  canViewActivity: boolean;
}>) {
  const t = useTranslations();
  // With hideMessages, treat 'messages' as 'profile' (tab is filtered out of the bar)
  const effective: MemberTab = hideMessages && tab === 'messages' ? 'profile' : tab;

  if (effective === 'messages') {
    if (!member.userId) {
      return (
        <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
          {t('projects.memberDetails.noUserIdDm')}
        </div>
      );
    }
    return <EmbeddedDmChat targetUserId={member.userId} />;
  }

  if (!member.userId) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
        {t('projects.memberDetails.noUserId')}
      </div>
    );
  }

  return (
    <MemberProfileTabs
      tab={effective}
      userId={member.userId}
      canViewActivity={canViewActivity}
    />
  );
}

function MemberProfileTabs({
  tab, userId, canViewActivity,
}: Readonly<{
  tab: MemberTab;
  userId: string;
  canViewActivity: boolean;
}>) {
  const t = useTranslations();
  const { userId: viewerUserId } = useAuth();
  const profileQuery = useMemberProfile(userId);
  const isSelf = !!viewerUserId && viewerUserId === userId;

  if (tab === 'activity') {
    // Self can always view own activity; admins can view anyone's.
    return (
      <div className="flex-1 min-h-0 overflow-y-auto">
        <MemberActivityTab userId={userId} canView={canViewActivity || isSelf} />
      </div>
    );
  }

  if (profileQuery.isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{t('projects.memberDetails.loading')}</span>
      </div>
    );
  }

  if (!profileQuery.data) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
        {t('projects.memberDetails.memberNotFound')}
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      {tab === 'profile' && <MemberOverviewTab profile={profileQuery.data} />}
      {tab === 'common' && <MemberCommonTab userId={userId} isSelf={isSelf} />}
    </div>
  );
}

function MemberWorkingHoursContent({ memberId }: Readonly<{ memberId: string }>) {
  const t = useTranslations();
  const { data: workingHours, isLoading } = useMemberWorkingHours(memberId);
  const updateMemberWorkingHours = useUpdateMemberWorkingHours();
  const [hours, setHours] = useState<WorkingHours>(DEFAULT_HOURS);
  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (workingHours) setHours(workingHours);
  }, [workingHours]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const handleChange = (next: WorkingHours) => {
    setHours(next);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        await updateMemberWorkingHours.mutateAsync({ memberId, workingHours: next });
      } catch {
        toast.error(t('projects.memberDetails.toasts.failedUpdateWorkingHours'));
      }
    }, 500);
  };

  return (
    <div className="px-4 py-10">
      <div className="w-fit max-w-full mx-auto">
        <div className="mb-4">
          <h3 className="text-base font-semibold">{t('projects.memberDetails.workingHours.title')}</h3>
          <p className="text-sm text-muted-foreground">
            {t('projects.memberDetails.workingHours.description')}
          </p>
        </div>
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <WorkingHoursEditor value={hours} onChange={handleChange} />
        )}
      </div>
    </div>
  );
}
