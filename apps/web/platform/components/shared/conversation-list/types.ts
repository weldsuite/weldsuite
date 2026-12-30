import type { ReactNode } from 'react';

export interface ConversationItem {
  id: string;
  name: string;
  /** Shown before the name, e.g. "To:" on rows of mail the user sent. */
  namePrefix?: string;
  email?: string;
  avatarUrl?: string;
  /**
   * Whom the avatar shows when it isn't the sender in `name` and `email`: the
   * first recipient on rows of mail the user sent ("To: Jane"). An empty
   * `email` looks up no member. `avatarUrl` is then this person's picture.
   */
  avatarPerson?: { name: string; email: string };
  /** Drawn in place of a person's avatar, e.g. the app logo of a record's chat in WeldChat. */
  avatar?: ReactNode;
  subject: string;
  preview: string;
  date: Date;
  isRead: boolean;
  isStarred: boolean;
  /** Shows a flag next to the star. Set importantLabel too, for screen readers. */
  isImportant?: boolean;
  importantLabel?: string;
  /** A short status line under the preview, e.g. "Snoozed until 25 Oct, 08:00". */
  statusLabel?: string;
  hasAttachments: boolean;
  labels: string[];
  labelColors?: Record<string, string>;
  messageCount: number;
  unreadCount: number;
  /** Small icons or counts shown before the date (muted, mentions, a live call). */
  indicators?: ReactNode;
}

export interface ConversationListProps {
  items: ConversationItem[];
  selectedId?: string;
  getItemUrl: (item: ConversationItem) => string;
  onItemClick?: (item: ConversationItem) => void;
  filterContent?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  /** The main action when it is more than a button with `actionLabel` (a menu): takes the place of that button. */
  action?: ReactNode;
  /** Placeholder of the search field; "Search…" by default. */
  searchPlaceholder?: string;
  isPinned?: (id: string) => boolean;
  onTogglePin?: (id: string) => void;
  onToggleStar?: (id: string) => void;
  contextMenuItems?: (item: ConversationItem) => ReactNode;
  onLabelDrop?: (item: ConversationItem, labelData: { name: string; accountIds?: string[] }) => void;
  error?: string | null;
  /** Heads the error in place of "Failed to load messages", for a list of something else. */
  errorTitle?: string;
  /** Shows "Try again" under the error. */
  onRetry?: () => void;
  currentPage?: number;
  totalPages?: number;
  totalCount?: number;
  pageSize?: number;
  getPageUrl?: (page: number) => string;
  emptyMessage?: string;
  isLoading?: boolean;
  footer?: ReactNode;
  /** Rows above the list, under the toolbar, that scroll with it (WeldDesk's waiting calls). */
  header?: ReactNode;
  /**
   * When set, the search box belongs to the caller: every change is reported
   * here and the list is not filtered locally (the caller searches its whole
   * data set, not just the page that is loaded).
   */
  onSearchChange?: (query: string) => void;
  /** The search text, when the caller keeps it (with `onSearchChange`): still there when the list is drawn anew. */
  searchValue?: string;
  /** Start with the selected row in view: for a list that is drawn anew when a row is opened. */
  startAtSelected?: boolean;
  /** Leave out the "N unread" chip under a multi-message row (the unread dot stays). */
  hideUnreadCount?: boolean;
  /** Leave out the blue dot on unread rows (they stay bold): for rows that are work to do rather than unread. */
  hideUnreadDot?: boolean;
  /** How many letters a row's avatar shows at most (2 by default; WeldMail shows 1). */
  avatarInitials?: 1 | 2;
  /** How many lines a row's subject takes (1 by default; WeldChat's last message has up to 2). */
  subjectLines?: 1 | 2;
}

export interface ConversationListItemProps {
  item: ConversationItem;
  /** Where the row goes. Leave out for a row that isn't a link: it is a button when `onClick` is set. */
  href?: string;
  isSelected?: boolean;
  isPinned?: boolean;
  onClick?: () => void;
  onToggleStar?: () => void;
  contextMenuContent?: ReactNode;
  onLabelDrop?: (labelData: { name: string; accountIds?: string[] }) => void;
  /** Reduced vertical padding/spacing for tight surfaces (e.g. home widgets). */
  compact?: boolean;
  /** Leave out the "N unread" chip (the unread dot stays). */
  hideUnreadCount?: boolean;
  /** Leave out the unread dot (the row stays bold). */
  hideUnreadDot?: boolean;
  /** How many letters the avatar shows at most (2 by default). */
  avatarInitials?: 1 | 2;
  /** How many lines the subject takes at most (1 by default). */
  subjectLines?: 1 | 2;
  /**
   * A control at the row's bottom right, such as Pick up on a waiting call. It sits
   * beside the row's link or button, never inside it, so it stays a control of its own.
   */
  action?: ReactNode;
}
