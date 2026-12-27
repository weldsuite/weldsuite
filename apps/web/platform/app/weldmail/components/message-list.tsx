
import React, { useEffect, useState, useMemo, useRef } from 'react';
import { useParams, useRouter } from '@/lib/router';
import { Star, Pin, Archive, Trash2, Tag, Clock, Calendar as CalendarIcon, X, Reply, ReplyAll, Forward, Paperclip, Search, ExternalLink, FolderInput, BellOff, ListChecks, Eye, EyeOff, Inbox, AlertCircle, Loader2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { FilterButton } from '@weldsuite/ui/components/filter-button';
import { Input } from '@weldsuite/ui/components/input';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Separator } from '@weldsuite/ui/components/separator';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Calendar } from '@weldsuite/ui/components/calendar';
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
} from '@weldsuite/ui/components/context-menu';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { usePermissions } from '@weldsuite/permissions/react';
import { mailApi } from '../lib/api-client';
import { absoluteMailUrl, buildMailItemUrl, currentMailHref } from '../lib/mail-urls';
import { hasLabel } from '../lib/message-labels';
import { SNOOZE_PRESETS } from '../lib/snooze-presets';
import {
  earliestSnoozedUntil,
  isOutgoingFolder,
  outgoingRecipients,
  outgoingRowFields,
  snoozedMessageIds,
  type RowRecipient,
} from '../lib/row-display';
import { AddMailTaskDialog, type MailTaskDraft } from './add-mail-task-dialog';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useCancelScheduledEmail } from './cancel-scheduled-dialog';
import type { Mail as MailTypes } from '@/lib/api/types/apps/mail.types';
import type { ThreadSummary } from '../lib/thread-utils';
import { ConversationList, type ConversationItem } from '@/components/shared/conversation-list';
import {
  useArchiveThread,
  useTrashThread,
  useDeleteMailDraft,
  useMarkThreadAsRead,
  useMarkThreadAsSpam,
  useUpdateThreadLabels,
  useArchiveMailMessage,
  useMoveToTrash,
  useMarkMailRead,
  useMarkFolderAsRead,
  useMarkAsSpam,
  useSnoozeEmail,
  useUnsnoozeEmail,
  useMailLabels,
  useBulkMailAction,
  useStarThread,
  usePinThread,
  useToggleMailStar,
  type MailThreadSearch,
} from '@/hooks/queries/use-mail-queries';
import { isSystemLabel } from '../lib/label-config';
import { useI18n } from '@/lib/i18n/provider';
import { toPublicPath } from '@/lib/workspace-url-rewrite';
import { formatLocalized } from '@/lib/i18n/date-locale';

type EmailMessage = MailTypes.Email;

/** The sidebar's name for each system folder slug that can be marked read. */
const SYSTEM_FOLDER_NAME_KEYS = {
  inbox: 'inbox',
  promotions: 'promotions',
  starred: 'starred',
  sent: 'sent',
  snoozed: 'snoozed',
  important: 'important',
  all: 'allMail',
  archive: 'archive',
  spam: 'spam',
  trash: 'trash',
} as const;

/** Drafts and Scheduled hold mail still being written or sent: nothing to read. */
function canMarkFolderRead(folder: string): boolean {
  return !['drafts', 'scheduled'].includes(folder.toLowerCase());
}

function scheduledPreview(scheduledFor: string | number | Date, scheduledLabel?: (date: string) => string): string {
  const formatted = format(new Date(scheduledFor), 'PPp');
  return scheduledLabel ? scheduledLabel(formatted) : `Scheduled for ${formatted}`;
}

function threadPreviewText(thread: ThreadSummary, isScheduled: boolean, isUnified?: boolean, scheduledLabel?: (date: string) => string): string {
  if (isScheduled) return scheduledPreview(thread.scheduledFor!, scheduledLabel);
  if (isUnified && thread.accountEmail) return `[${thread.accountEmail}] ${thread.preview}`;
  return thread.preview;
}

/** The strings a list row needs beyond what the thread itself carries. */
interface RowText {
  scheduledPreview: (date: string) => string;
  toPrefix: string;
  noRecipient: string;
  snoozedUntil: (date: string) => string;
  important: string;
  muted: string;
}

/**
 * The WeldMail draft a row stands for. Only an account's own Drafts view lists
 * draft records (rows with a `draftId`); the unified Drafts view lists
 * ordinary threads.
 */
export function draftIdOf(thread: ThreadSummary): string | undefined {
  const draftId = (thread as ThreadSummary & { draftId?: unknown }).draftId;
  return typeof draftId === 'string' && draftId ? draftId : undefined;
}

function toRowRecipients(list: EmailMessage['to']): RowRecipient[] {
  return (list ?? []).map((entry) => (typeof entry === 'string' ? { email: entry } : entry));
}

/** The mark on a muted conversation's row. */
function mutedIndicator(labels: string[] | undefined, label: string) {
  return hasLabel(labels, 'muted') ? (
    <BellOff className="h-3 w-3 text-muted-foreground" role="img" aria-label={label} />
  ) : undefined;
}

function threadToConversationItem(thread: ThreadSummary, folder: string, isUnified: boolean | undefined, text: RowText): ConversationItem {
  const isScheduled = Boolean(thread.sendStatus === 'scheduled' && thread.scheduledFor);
  const snoozedUntil = earliestSnoozedUntil(thread.messages);
  const sender = {
    name: thread.latestSender || 'Unknown',
    avatarUrl: thread.latestSenderAvatarUrl ?? undefined,
    namePrefix: undefined as string | undefined,
  };
  const who = isOutgoingFolder(folder)
    ? outgoingRowFields(outgoingRecipients(thread, folder), text)
    : sender;

  return {
    id: thread.threadId,
    ...who,
    email: thread.latestSenderEmail,
    subject: thread.subject,
    preview: threadPreviewText(thread, isScheduled, isUnified, text.scheduledPreview),
    date: new Date(thread.latestDate),
    isRead: thread.unreadCount === 0,
    isStarred: thread.isStarred,
    isImportant: hasLabel(thread.labels, 'IMPORTANT') || (thread.messages ?? []).some((m) => m.isImportant),
    importantLabel: text.important,
    indicators: mutedIndicator(thread.labels, text.muted),
    statusLabel: snoozedUntil ? text.snoozedUntil(formatLocalized(snoozedUntil, 'PPp')) : undefined,
    hasAttachments: thread.hasAttachments,
    labels: isScheduled
      ? [...thread.labels, 'scheduled']
      : thread.labels,
    messageCount: thread.messageCount,
    unreadCount: thread.unreadCount,
    // Store extra fields for URL generation and context menu actions
    _latestMessageId: thread.latestMessageId,
    _accountId: thread.accountId,
    _accountEmail: thread.accountEmail,
  } as ConversationItem & { _latestMessageId: string; _accountId?: string; _accountEmail?: string };
}

function emailToConversationItem(email: EmailMessage, folder: string, text: RowText): ConversationItem {
  const isScheduled = email.sendStatus === 'scheduled' && email.scheduledFor;
  // `from` can be either a string ("Name <email>") or an EmailAddress object
  // with an `avatarUrl` field projected by the api-worker mail list route.
  const fromAvatar =
    typeof email.from === 'object' && email.from !== null
      ? ((email.from as { avatarUrl?: string | null }).avatarUrl ?? undefined)
      : undefined;
  const sender = {
    name: email.fromEmail || (typeof email.from === 'string' ? email.from : email.from?.name) || 'Unknown',
    avatarUrl: fromAvatar,
    namePrefix: undefined as string | undefined,
  };
  const who = isOutgoingFolder(folder) ? outgoingRowFields(toRowRecipients(email.to), text) : sender;

  return {
    id: email.id,
    ...who,
    email: email.fromEmail,
    subject: email.subject || '',
    preview: isScheduled
      ? scheduledPreview(email.scheduledFor ?? 0, text.scheduledPreview)
      : email.preview || email.bodyText?.slice(0, 100) || '',
    date: new Date(email.date ?? 0),
    isRead: email.isRead,
    isStarred: email.isStarred,
    isImportant: email.isImportant || hasLabel(email.labels, 'IMPORTANT'),
    importantLabel: text.important,
    indicators: mutedIndicator(email.labels, text.muted),
    hasAttachments: email.hasAttachments,
    labels: isScheduled
      ? [...(email.labels || []), 'scheduled']
      : email.labels || [],
    messageCount: 1,
    unreadCount: email.isRead ? 0 : 1,
  };
}

// ---- Gmail-style mail filter -------------------------------------------------
// The Filter button opens a Gmail-like form (From / To / Subject / Has the words /
// Doesn't have / Size / Date within / Has attachment). The form is a *draft* that
// is applied to the visible list only when the user clicks Search.

type MailFilterSizeOp = 'gt' | 'lt';
type MailFilterSizeUnit = 'bytes' | 'kb' | 'mb';
type MailFilterDateWithin = '1d' | '3d' | '1w' | '2w' | '1m' | '2m' | '6m' | '1y';

interface MailFilter {
  from?: string;
  to?: string;
  subject?: string;
  hasWords?: string;
  doesntHave?: string;
  sizeOp?: MailFilterSizeOp;
  sizeValue?: string;
  sizeUnit?: MailFilterSizeUnit;
  dateWithin?: MailFilterDateWithin;
  dateWithinDate?: Date;
  hasAttachment?: boolean;
}

const SIZE_UNIT_BYTES: Record<MailFilterSizeUnit, number> = { bytes: 1, kb: 1024, mb: 1024 * 1024 };
const DATE_WITHIN_DAYS: Record<MailFilterDateWithin, number> = {
  '1d': 1, '3d': 3, '1w': 7, '2w': 14, '1m': 30, '2m': 60, '6m': 180, '1y': 365,
};

function mailFilterHasSize(f: MailFilter): boolean {
  return !!f.sizeValue && Number(f.sizeValue) > 0;
}
function mailFilterHasDate(f: MailFilter): boolean {
  return !!f.dateWithin && !!f.dateWithinDate;
}

function countActiveFilters(f: MailFilter): number {
  let n = 0;
  if (f.from?.trim()) n++;
  if (f.to?.trim()) n++;
  if (f.subject?.trim()) n++;
  if (f.hasWords?.trim()) n++;
  if (f.doesntHave?.trim()) n++;
  if (mailFilterHasSize(f)) n++;
  if (mailFilterHasDate(f)) n++;
  if (f.hasAttachment) n++;
  return n;
}

// Flatten a `from`/`to` value (string, EmailAddress object, or an array of either)
// into a single searchable string of names + emails.
function addressToText(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(addressToText).join(' ');
  const obj = value as { name?: string; email?: string };
  return [obj.name, obj.email].filter(Boolean).join(' ');
}

// Space-separated terms are ANDed (Gmail behaviour); empty query matches everything.
function includesAllTokens(haystack: string, query: string): boolean {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const h = haystack.toLowerCase();
  return tokens.every((tok) => h.includes(tok));
}
function includesAnyToken(haystack: string, query: string): boolean {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  const h = haystack.toLowerCase();
  return tokens.some((tok) => h.includes(tok));
}

function sizeMatches(bytes: number | null | undefined, f: MailFilter): boolean {
  if (!mailFilterHasSize(f)) return true;
  if (bytes == null) return false;
  const threshold = Number(f.sizeValue) * SIZE_UNIT_BYTES[f.sizeUnit ?? 'mb'];
  return (f.sizeOp ?? 'gt') === 'lt' ? bytes < threshold : bytes > threshold;
}

function dateWithinMatches(date: Date | null | undefined, f: MailFilter): boolean {
  if (!mailFilterHasDate(f)) return true;
  if (!date) return false;
  const days = DATE_WITHIN_DAYS[f.dateWithin!];
  const diff = Math.abs(date.getTime() - f.dateWithinDate!.getTime());
  return diff <= days * 24 * 60 * 60 * 1000;
}

interface FilterTexts {
  fromText: string;
  toText: string;
  subject: string;
  /** Lazily builds the "has the words" search blob (only needed for word filters). */
  getBlob: () => string;
}

// `textSearchOnServer`: the server already narrowed the list by free text
// (`search`, which folds in "has the words") and "doesn't have"
// (`excludeWords`) — see `serverFilter` below. A list without a server filter
// (drafts) checks both here instead, against what the row already carries:
// thread-list messages never carry a body (`ThreadListMessageRow`), so this
// never reads `textBody`/`htmlBody`.
function wordFiltersMatch(f: MailFilter, getBlob: () => string, textSearchOnServer: boolean): boolean {
  if (textSearchOnServer) return true;
  if (!f.hasWords?.trim() && !f.doesntHave?.trim()) return true;
  const blob = getBlob();
  if (f.hasWords?.trim() && !includesAllTokens(blob, f.hasWords)) return false;
  if (f.doesntHave?.trim() && includesAnyToken(blob, f.doesntHave)) return false;
  return true;
}

// From / To / Subject / word filters shared by the thread and message matchers.
function textFiltersMatch(f: MailFilter, texts: FilterTexts, textSearchOnServer = false): boolean {
  if (f.from?.trim() && !includesAllTokens(texts.fromText, f.from)) return false;
  if (f.to?.trim() && !includesAllTokens(texts.toText, f.to)) return false;
  if (f.subject?.trim() && !includesAllTokens(texts.subject, f.subject)) return false;
  return wordFiltersMatch(f, texts.getBlob, textSearchOnServer);
}

function threadSizeMatches(msgs: NonNullable<ThreadSummary['messages']>, f: MailFilter): boolean {
  if (!mailFilterHasSize(f)) return true;
  const maxSize = msgs.reduce((mx, m) => Math.max(mx, m.sizeBytes ?? 0), 0);
  return sizeMatches(maxSize || null, f);
}

function threadMatchesFilter(thread: ThreadSummary, f: MailFilter, textSearchOnServer: boolean): boolean {
  if (countActiveFilters(f) === 0) return true;
  if (f.hasAttachment && !thread.hasAttachments) return false;

  const msgs = thread.messages ?? [];
  const fromText = [thread.latestSender, thread.latestSenderEmail, ...(thread.participants ?? []), ...msgs.map((m) => addressToText(m.from))].join(' ');
  const texts: FilterTexts = {
    fromText,
    toText: f.to?.trim() ? msgs.map((m) => addressToText(m.to)).join(' ') : '',
    subject: thread.subject ?? '',
    // Thread-list messages carry no body — this only ever runs when
    // `textSearchOnServer` is false (drafts), where `msgs` is always `[]`.
    getBlob: () => [thread.subject, thread.preview, fromText, ...msgs.map((m) => `${m.preview ?? ''} ${m.subject ?? ''}`)].join(' '),
  };
  if (!textFiltersMatch(f, texts, textSearchOnServer)) return false;
  if (!threadSizeMatches(msgs, f)) return false;

  return !mailFilterHasDate(f) || dateWithinMatches(thread.latestDate ? new Date(thread.latestDate) : null, f);
}

function messageMatchesFilter(message: EmailMessage, f: MailFilter): boolean {
  if (countActiveFilters(f) === 0) return true;
  if (f.hasAttachment && !message.hasAttachments) return false;

  const fromText = [message.fromEmail, addressToText(message.from)].filter(Boolean).join(' ');
  const toText = addressToText(message.to as unknown);
  const texts: FilterTexts = {
    fromText,
    toText,
    subject: message.subject ?? '',
    getBlob: () => [message.subject, message.preview, message.bodyText, fromText, toText].filter(Boolean).join(' '),
  };
  if (!textFiltersMatch(f, texts)) return false;

  if (mailFilterHasSize(f) && !sizeMatches((message.size as number | undefined) ?? null, f)) return false;

  return !mailFilterHasDate(f) || dateWithinMatches(message.date ? new Date(message.date) : null, f);
}

interface MessageListProps {
  messages?: EmailMessage[];
  threads?: ThreadSummary[];
  accountId: string;
  folder: string;
  selectedMessageId?: string;
  error?: string | null;
  /** Loads the list again after `error`. */
  onRetry?: () => void;
  totalCount?: number;
  /** When set, the list loads more threads as the sentinel scrolls into view. */
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  onFetchNextPage?: () => void;
  isLoading?: boolean;
  isUnified?: boolean;
  onThreadLabelUpdate?: (threadId: string, labelName: string, action: 'add' | 'remove') => void;
  /**
   * Reports the search box and the Filter panel's text fields so the caller
   * can query the server with them. Without it both only narrow the threads
   * already loaded.
   */
  onServerFilterChange?: (filter: MailThreadSearch) => void;
}

export function MessageList({
  messages = [],
  threads,
  accountId,
  folder,
  selectedMessageId: propSelectedMessageId,
  error,
  onRetry,
  totalCount = 0,
  hasNextPage = false,
  isFetchingNextPage = false,
  onFetchNextPage,
  isLoading = false,
  isUnified = false,
  onThreadLabelUpdate,
  onServerFilterChange,
}: Readonly<MessageListProps>) {
  const { t, plural } = useI18n();
  const displayMode = threads ? 'threads' : 'messages';
  const params = useParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const selectedMessageId = (params?.messageId as string) || propSelectedMessageId;
  const archiveThread = useArchiveThread();
  const trashThread = useTrashThread();
  const deleteDraft = useDeleteMailDraft();
  const markThreadAsRead = useMarkThreadAsRead();
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const markThreadAsSpam = useMarkThreadAsSpam();
  const updateThreadLabels = useUpdateThreadLabels();
  const archiveMessage = useArchiveMailMessage();
  const trashMessage = useMoveToTrash();
  const markMailRead = useMarkMailRead();
  const markFolderAsRead = useMarkFolderAsRead();
  const [markAllReadOpen, setMarkAllReadOpen] = useState(false);
  // Cancelling a scheduled mail asks first and puts it back in Drafts.
  const cancelScheduled = useCancelScheduledEmail();
  const markAsSpam = useMarkAsSpam();
  const snoozeEmail = useSnoozeEmail();
  const unsnoozeEmail = useUnsnoozeEmail();
  const bulkAction = useBulkMailAction();
  const starThread = useStarThread();
  const pinThread = usePinThread();
  const toggleMailStar = useToggleMailStar();
  const { canAny } = usePermissions();
  const canCreateTask = canAny('tasks:create', 'weldflow:tasks:create');
  const [taskDraft, setTaskDraft] = useState<MailTaskDraft | null>(null);
  const { data: labelsData } = useMailLabels(isUnified ? undefined : accountId, !isUnified && !!accountId);
  const mailLabels = useMemo(() => labelsData?.data ?? [], [labelsData]);
  // "Label as" offers the labels people made. The label list also has a row
  // per system folder (Sent, Drafts, Scheduled …), which nobody should be able
  // to stick on a mail by hand.
  const userLabels = useMemo(
    () => mailLabels.filter((l) => !l.isSystem && !isSystemLabel(l.name.toLowerCase())),
    [mailLabels],
  );
  const labelColorMap: Record<string, string> = useMemo(
    () =>
      Object.fromEntries(
        mailLabels
          .filter((l) => l.color?.startsWith('#'))
          .map((l) => [l.name, l.color as string])
      ),
    [mailLabels]
  );

  const getMessageUrl = (messageId: string, threadAccountId?: string) =>
    buildMailItemUrl({
      isUnified,
      accountId,
      folder,
      messageId,
      threadAccountId,
    });

  // Infinite scroll: load the next page when the sentinel enters view.
  useEffect(() => {
    const node = loadMoreSentinelRef.current;
    if (!node || !onFetchNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
          onFetchNextPage();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [onFetchNextPage, hasNextPage, isFetchingNextPage]);

  // Gmail-style filter state. `draftFilter` is the in-progress form; it is
  // applied to the visible list (`appliedFilter`) only when the user clicks Search.
  const [appliedFilter, setAppliedFilter] = useState<MailFilter>({});
  const [draftFilter, setDraftFilter] = useState<MailFilter>({});
  const [filterOpen, setFilterOpen] = useState(false);

  const activeFilterCount = countActiveFilters(appliedFilter);

  // Thread id -> ThreadSummary lookup for row and context menu actions
  const threadMap = useMemo(() => {
    const map = new Map<string, ThreadSummary>();
    (threads || []).forEach(t => map.set(t.threadId, t));
    return map;
  }, [threads]);

  // The search box and the Filter panel's text fields are sent to the server:
  // they must find mail that is on another page or in another folder, and
  // thread-list rows no longer carry a message body to search client-side
  // anyway. The remaining filters (size, date) still narrow the result on the
  // client. "Doesn't have" goes to the server too (`excludeWords`): applied to
  // the loaded page only, it would leave the unloaded pages unfiltered.
  const [searchQuery, setSearchQuery] = useState('');
  const textSearchOnServer = !!onServerFilterChange;
  const serverFilter: MailThreadSearch = {
    search: [searchQuery, appliedFilter.hasWords].filter((s) => s?.trim()).join(' '),
    from: appliedFilter.from,
    to: appliedFilter.to,
    subject: appliedFilter.subject,
    excludeWords: appliedFilter.doesntHave,
    hasAttachment: appliedFilter.hasAttachment,
  };
  const serverFilterKey = JSON.stringify(serverFilter);
  useEffect(() => {
    onServerFilterChange?.(JSON.parse(serverFilterKey) as MailThreadSearch);
    // onServerFilterChange is a state setter in the layouts; the key carries the change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverFilterKey]);

  // Star and pin are server state (the STARRED / PINNED system labels), so
  // they survive a reload and show in the Starred folder.
  const toggleThreadStar = (thread: ThreadSummary) => {
    const on = !thread.isStarred;
    const threadAccountId = (isUnified && thread.accountId) ? thread.accountId : accountId;
    onThreadLabelUpdate?.(thread.threadId, 'STARRED', on ? 'add' : 'remove');
    starThread.mutate({ accountId: threadAccountId, threadId: thread.threadId, on }, {
      onSuccess: () => toast.success(on ? t.mail.messageList.conversationStarred : t.mail.messageList.starRemoved),
      onError: () => {
        onThreadLabelUpdate?.(thread.threadId, 'STARRED', on ? 'remove' : 'add');
        toast.error(t.mail.messageList.failedToUpdateLabel);
      },
    });
  };
  const toggleThreadPin = (thread: ThreadSummary) => {
    const on = !thread.labels?.includes('PINNED');
    const threadAccountId = (isUnified && thread.accountId) ? thread.accountId : accountId;
    onThreadLabelUpdate?.(thread.threadId, 'PINNED', on ? 'add' : 'remove');
    pinThread.mutate({ accountId: threadAccountId, threadId: thread.threadId, on }, {
      onSuccess: () => toast.success(on ? t.mail.messageList.conversationPinned : t.mail.messageList.conversationUnpinned),
      onError: () => {
        onThreadLabelUpdate?.(thread.threadId, 'PINNED', on ? 'remove' : 'add');
        toast.error(t.mail.messageList.failedToUpdateLabel);
      },
    });
  };
  const toggleMessageStar = (item: ConversationItem) => {
    const on = !item.isStarred;
    toggleMailStar.mutate({ id: item.id, isStarred: on }, {
      onSuccess: () => toast.success(on ? t.mail.messageList.emailStarred : t.mail.messageList.starRemoved),
      onError: () => toast.error(t.mail.messageList.failedToUpdateLabel),
    });
  };
  const toggleMessagePin = (item: ConversationItem) => {
    const on = !item.labels?.includes('PINNED');
    const request = on
      ? mailApi.messages.addLabel(accountId, item.id, 'PINNED')
      : mailApi.messages.removeLabel(accountId, item.id, 'PINNED');
    request.then((result) => {
      if (!result.success) {
        toast.error(t.mail.messageList.failedToUpdateLabel);
        return;
      }
      toast.success(on ? t.mail.messageList.emailPinned : t.mail.messageList.emailUnpinned);
      void queryClient.invalidateQueries({ queryKey: ['mail'] });
    }).catch(() => toast.error(t.mail.messageList.failedToUpdateLabel));
  };
  const isItemPinned = (id: string) => {
    if (displayMode === 'threads') return threadMap.get(id)?.labels?.includes('PINNED') ?? false;
    return messages.find((m) => m.id === id)?.labels?.includes('PINNED') ?? false;
  };

  // Map + filter data to ConversationItem[]. Avatar URLs are projected
  // server-side onto each thread/message (resolved from the shared `contacts`
  // table by email match), so we just pass them through.
  const rowText = useMemo<RowText>(
    () => ({
      scheduledPreview: (date) => t.mail.messageList.scheduledPreview.replace('{date}', date),
      toPrefix: t.mail.messageList.toPrefix,
      noRecipient: t.mail.messageList.noRecipient,
      snoozedUntil: (date) => t.mail.inboxPage.snoozedUntilDate.replace('{date}', date),
      important: t.mail.messageList.importantMarker,
      muted: t.mail.messageList.muted,
    }),
    [t.mail.messageList, t.mail.inboxPage.snoozedUntilDate],
  );
  const items = useMemo(() => {
    if (displayMode === 'threads') {
      return (threads || [])
        .filter((thread) => threadMatchesFilter(thread, appliedFilter, textSearchOnServer))
        .map((thread) => {
          const item = threadToConversationItem(thread, folder, isUnified, rowText);
          const labelColors = Object.fromEntries(
            item.labels.filter((n) => labelColorMap[n]).map((n) => [n, labelColorMap[n]])
          );
          return { ...item, labelColors };
        });
    } else {
      return messages
        .filter((message) => messageMatchesFilter(message, appliedFilter))
        .map((msg) => {
          const item = emailToConversationItem(msg, folder, rowText);
          const labelColors = Object.fromEntries(
            item.labels.filter((n) => labelColorMap[n]).map((n) => [n, labelColorMap[n]])
          );
          return { ...item, labelColors };
        });
    }
  }, [displayMode, threads, messages, appliedFilter, textSearchOnServer, labelColorMap, isUnified, folder, rowText]);

  // URL generation. Must keep `page` so opening a message does not reset the list.
  const getItemUrl = (item: ConversationItem) => {
    if (displayMode === 'threads') {
      const extended = item as ConversationItem & { _latestMessageId?: string; _accountId?: string };
      return getMessageUrl(extended._latestMessageId || item.id, extended._accountId);
    }
    return getMessageUrl(item.id);
  };

  // Selected item matching
  const getSelectedId = () => {
    if (!selectedMessageId) return undefined;
    if (displayMode === 'threads') {
      // Match by latestMessageId
      const thread = (threads || []).find(t => t.latestMessageId === selectedMessageId);
      return thread?.threadId;
    }
    return selectedMessageId;
  };

  // Snooze submenu of a row's context menu: the presets, plus "Unsnooze" while
  // any of the row's mail is snoozed.
  const renderSnoozeMenu = (snoozeAccountId: string, messageId: string, snoozedIds: string[]) => (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <Clock className="h-4 w-4 mr-2.5" />
        {t.mail.messageList.snooze}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-48">
        {SNOOZE_PRESETS.map((preset) => (
          <ContextMenuItem
            key={preset.id}
            onClick={() => {
              snoozeEmail.mutate({ accountId: snoozeAccountId, messageId, data: { until: preset.until(new Date()).toISOString() } }, {
                onSuccess: () => toast.success(t.mail.messageList[preset.toastKey]),
                onError: () => toast.error(t.mail.messageList.failedToSnooze),
              });
            }}
          >
            {t.mail.messageList[preset.labelKey]}
          </ContextMenuItem>
        ))}
        {snoozedIds.length > 0 && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() => {
                unsnoozeEmail.mutate({ accountId: snoozeAccountId, messageIds: snoozedIds }, {
                  onSuccess: () => toast.success(t.mail.messageList.unsnoozed),
                  onError: () => toast.error(t.mail.messageList.failedToUnsnooze),
                });
              }}
            >
              {t.mail.snoozed.unsnooze}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );

  // "Add to Tasks": the task starts from the subject and carries who it is from,
  // a preview and an absolute link back to the mail.
  const buildTaskDraft = ({ subject, sender, preview, path }: { subject: string; sender: string; preview?: string; path: string }): MailTaskDraft => ({
    title: subject || t.mail.messageList.emailTask,
    description: [
      t.mail.messageList.taskFromLine.replace('{sender}', sender),
      preview ? t.mail.messageList.taskPreviewLine.replace('{preview}', preview) : null,
      t.mail.messageList.taskOpenMailLine.replace('{url}', absoluteMailUrl(path)),
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  const getDraftContextMenu = (draftId: string) => (
    <ContextMenuItem onClick={() => {
      deleteDraft.mutate(draftId, {
        onSuccess: () => toast.success(t.mail.messageList.draftDeleted),
        onError: () => toast.error(t.mail.messageList.failedToDeleteDraft),
      });
    }}>
      <Trash2 className="h-4 w-4 mr-0.5" />
      {t.mail.messageList.delete}
    </ContextMenuItem>
  );

  // Context menu for threads
  const getThreadContextMenu = (item: ConversationItem) => {
    const thread = threadMap.get(item.id);
    if (!thread) return null;
    // A draft record is not a message: it has no thread to trash, reply to or
    // snooze, only to open and delete.
    const draftId = draftIdOf(thread);
    if (draftId) return getDraftContextMenu(draftId);
    const pinned = thread.labels?.includes('PINNED') ?? false;
    const starred = thread.isStarred;
    const hasUnread = thread.unreadCount > 0;
    const threadAccountId = (isUnified && thread.accountId) ? thread.accountId : accountId;
    const threadMessageUrl = getMessageUrl(thread.latestMessageId, isUnified ? thread.accountId : undefined);
    const threadLabels = thread.labels || [];

    return (
      <>
        {/* Reply / Reply all / Forward */}
        <ContextMenuItem onClick={() => {
          router.push(threadMessageUrl);
          setTimeout(() => window.dispatchEvent(new CustomEvent('mail:action', { detail: { action: 'reply', messageId: thread.latestMessageId } })), 100);
        }}>
          <Reply className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.reply}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          router.push(threadMessageUrl);
          setTimeout(() => window.dispatchEvent(new CustomEvent('mail:action', { detail: { action: 'replyAll', messageId: thread.latestMessageId } })), 100);
        }}>
          <ReplyAll className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.replyAll}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          router.push(threadMessageUrl);
          setTimeout(() => window.dispatchEvent(new CustomEvent('mail:action', { detail: { action: 'forward', messageId: thread.latestMessageId } })), 100);
        }}>
          <Forward className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.forward}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          router.push(threadMessageUrl);
          setTimeout(() => window.dispatchEvent(new CustomEvent('mail:action', { detail: { action: 'forwardAttachment', messageId: thread.latestMessageId } })), 100);
        }}>
          <Paperclip className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.forwardAsAttachment}
        </ContextMenuItem>

        <ContextMenuSeparator />

        {/* Archive / Delete / Mark read / Snooze / Add to Tasks */}
        <ContextMenuItem onClick={() => {
          archiveThread.mutate({ accountId: threadAccountId, threadId: thread.threadId }, {
            onSuccess: (result) => toast.success(plural(result.archivedCount || 0, t.mail.messageList.archivedMessages)),
            onError: () => toast.error(t.mail.messageList.failedToArchive),
          });
        }}>
          <Archive className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.archive}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          trashThread.mutate({ accountId: threadAccountId, threadId: thread.threadId }, {
            onSuccess: (result) => toast.success(plural(result.trashedCount || 0, t.mail.messageList.movedToTrash)),
            onError: () => toast.error(t.mail.messageList.failedToDelete),
          });
        }}>
          <Trash2 className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.delete}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          markThreadAsRead.mutate({ accountId: threadAccountId, threadId: thread.threadId, isRead: hasUnread }, {
            onSuccess: () => toast.success(hasUnread ? t.mail.messageList.markedAsRead : t.mail.messageList.markedAsUnread),
          });
        }}>
          {hasUnread ? <Eye className="h-4 w-4 mr-0.5" /> : <EyeOff className="h-4 w-4 mr-0.5" />}
          {hasUnread ? t.mail.messageList.markAsRead : t.mail.messageList.markAsUnread}
        </ContextMenuItem>
        {renderSnoozeMenu(threadAccountId, thread.latestMessageId, snoozedMessageIds(thread.messages))}
        {canCreateTask && (
          <ContextMenuItem onClick={() => setTaskDraft(buildTaskDraft({
            subject: thread.subject,
            sender: thread.latestSenderEmail || thread.latestSender,
            preview: thread.preview,
            path: threadMessageUrl,
          }))}>
            <ListChecks className="h-4 w-4 mr-0.5" />
            {t.mail.messageList.addToTasks}
          </ContextMenuItem>
        )}

        <ContextMenuSeparator />

        {/* Move to / Label as / Mute */}
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <FolderInput className="h-4 w-4 mr-2.5" />
            {t.mail.messageList.moveTo}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-48">
            <ContextMenuItem onClick={() => {
              bulkAction.mutate({ messageIds: thread.messages.map((m) => m.id), action: 'restore' }, {
                onSuccess: () => toast.success(t.mail.messageList.movedToInbox),
                onError: () => toast.error(t.mail.messageList.failedToMove),
              });
            }}>
              <Inbox className="h-4 w-4 mr-0.5" /> {t.mail.messageList.labelInbox}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => {
              markThreadAsSpam.mutate({ accountId: threadAccountId, threadId: thread.threadId, isSpam: true }, {
                onSuccess: () => toast.success(t.mail.messageList.markedAsSpam),
                onError: () => toast.error(t.mail.messageList.failedToMarkAsSpam),
              });
            }}>
              <AlertCircle className="h-4 w-4 mr-0.5" /> {t.mail.messageList.labelSpam}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => {
              trashThread.mutate({ accountId: threadAccountId, threadId: thread.threadId }, {
                onSuccess: () => toast.success(t.mail.messageList.movedToTrashSingle),
                onError: () => toast.error(t.mail.messageList.failedToMove),
              });
            }}>
              <Trash2 className="h-4 w-4 mr-0.5" /> {t.mail.messageList.labelTrash}
            </ContextMenuItem>
            {/* Custom folder move removed — use labels instead */}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <Tag className="h-4 w-4 mr-2.5" />
            {t.mail.messageList.labelAs}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-48 max-h-64 overflow-y-auto">
            {userLabels.length > 0 ? userLabels.map((label) => {
              const isApplied = threadLabels.includes(label.name);
              return (
                <ContextMenuItem key={label.id} onClick={() => {
                  updateThreadLabels.mutate({ accountId: threadAccountId, threadId: thread.threadId, labelName: label.name, action: isApplied ? 'remove' : 'add' }, {
                    onSuccess: () => toast.success(isApplied ? t.mail.messageList.labelRemovedToast.replace('{name}', label.name) : t.mail.messageList.labelAddedToast.replace('{name}', label.name)),
                    onError: () => toast.error(t.mail.messageList.failedToUpdateLabel),
                  });
                }}>
                  <span className="w-2 h-2 rounded-full mr-2 flex-shrink-0" style={{ backgroundColor: label.color || '#6b7280' }} />
                  <span className="flex-1">{label.name}</span>
                  {isApplied && <span className="text-xs text-muted-foreground ml-1">✓</span>}
                </ContextMenuItem>
              );
            }) : (
              <ContextMenuItem disabled>{t.mail.messageList.noLabels}</ContextMenuItem>
            )}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuItem onClick={() => {
          updateThreadLabels.mutate({ accountId: threadAccountId, threadId: thread.threadId, labelName: 'muted', action: threadLabels.includes('muted') ? 'remove' : 'add' }, {
            onSuccess: () => toast.success(threadLabels.includes('muted') ? t.mail.messageList.conversationUnmuted : t.mail.messageList.conversationMuted),
            onError: () => toast.error(t.mail.messageList.failedToMute),
          });
        }}>
          <BellOff className="h-4 w-4 mr-0.5" />
          {threadLabels.includes('muted') ? t.mail.messageList.unmute : t.mail.messageList.mute}
        </ContextMenuItem>

        <ContextMenuSeparator />

        {/* Star / Pin */}
        <ContextMenuItem onClick={() => toggleThreadStar(thread)}>
          <Star className={cn('h-4 w-4 mr-0.5', starred && 'text-yellow-500 fill-yellow-500')} />
          {starred ? t.mail.messageList.unstar : t.mail.messageList.star}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => toggleThreadPin(thread)}>
          <Pin className={cn('h-4 w-4 mr-0.5', pinned && 'text-blue-500 fill-blue-500')} />
          {pinned ? t.mail.messageList.unpin : t.mail.messageList.pin}
        </ContextMenuItem>

        {thread.sendStatus === 'scheduled' && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() => cancelScheduled.requestCancel(threadAccountId, thread.latestMessageId)}
              className="text-orange-600 focus:text-orange-600 focus:bg-orange-50 hover:bg-orange-50"
            >
              <X className="h-4 w-4 mr-0.5 text-orange-600" />
              {t.mail.messageList.cancelSchedule}
            </ContextMenuItem>
          </>
        )}

        <ContextMenuSeparator />

        {/* Search / Open in new window */}
        <ContextMenuItem onClick={() => {
          const sender = thread.latestSenderEmail || thread.latestSender;
          setAppliedFilter((prev) => ({ ...prev, from: sender }));
          setDraftFilter((prev) => ({ ...prev, from: sender }));
          toast.success(t.mail.messageList.filteringEmailsFrom.replace('{sender}', sender));
        }}>
          <Search className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.findEmailsFromSender}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          window.open(toPublicPath(threadMessageUrl), '_blank');
        }}>
          <ExternalLink className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.openInNewWindow}
        </ContextMenuItem>
      </>
    );
  };

  // Context menu for individual messages (non-thread mode)
  const getMessageContextMenu = (item: ConversationItem) => {
    const pinned = item.labels?.includes('PINNED') ?? false;
    const starred = item.isStarred;
    const itemMessageUrl = getMessageUrl(item.id);
    const msgLabels = item.labels || [];
    const hasUnread = !item.isRead;

    return (
      <>
        {/* Reply / Reply all / Forward */}
        <ContextMenuItem onClick={() => {
          router.push(itemMessageUrl);
          setTimeout(() => window.dispatchEvent(new CustomEvent('mail:action', { detail: { action: 'reply', messageId: item.id } })), 100);
        }}>
          <Reply className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.reply}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          router.push(itemMessageUrl);
          setTimeout(() => window.dispatchEvent(new CustomEvent('mail:action', { detail: { action: 'replyAll', messageId: item.id } })), 100);
        }}>
          <ReplyAll className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.replyAll}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          router.push(itemMessageUrl);
          setTimeout(() => window.dispatchEvent(new CustomEvent('mail:action', { detail: { action: 'forward', messageId: item.id } })), 100);
        }}>
          <Forward className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.forward}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          router.push(itemMessageUrl);
          setTimeout(() => window.dispatchEvent(new CustomEvent('mail:action', { detail: { action: 'forwardAttachment', messageId: item.id } })), 100);
        }}>
          <Paperclip className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.forwardAsAttachment}
        </ContextMenuItem>

        <ContextMenuSeparator />

        {/* Archive / Delete / Mark read / Snooze / Add to Tasks */}
        <ContextMenuItem onClick={() => {
          archiveMessage.mutate(item.id, {
            onSuccess: () => toast.success(t.mail.messageList.emailArchived),
            onError: () => toast.error(t.mail.messageList.failedToArchive),
          });
        }}>
          <Archive className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.archive}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          trashMessage.mutate(item.id, {
            onSuccess: () => toast.success(t.mail.messageList.movedToTrashSingle),
            onError: () => toast.error(t.mail.messageList.failedToDelete),
          });
        }}>
          <Trash2 className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.delete}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          markMailRead.mutate({ id: item.id, isRead: hasUnread }, {
            onSuccess: () => toast.success(hasUnread ? t.mail.messageList.markedAsRead : t.mail.messageList.markedAsUnread),
          });
        }}>
          {hasUnread ? <Eye className="h-4 w-4 mr-0.5" /> : <EyeOff className="h-4 w-4 mr-0.5" />}
          {hasUnread ? t.mail.messageList.markAsRead : t.mail.messageList.markAsUnread}
        </ContextMenuItem>
        {renderSnoozeMenu(accountId, item.id, hasLabel(item.labels, 'SNOOZED') ? [item.id] : [])}
        {canCreateTask && (
          <ContextMenuItem onClick={() => setTaskDraft(buildTaskDraft({
            subject: item.subject,
            sender: item.email || item.name,
            preview: item.preview,
            path: itemMessageUrl,
          }))}>
            <ListChecks className="h-4 w-4 mr-0.5" />
            {t.mail.messageList.addToTasks}
          </ContextMenuItem>
        )}

        <ContextMenuSeparator />

        {/* Move to / Label as / Mute */}
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <FolderInput className="h-4 w-4 mr-2.5" />
            {t.mail.messageList.moveTo}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-48">
            <ContextMenuItem onClick={() => {
              bulkAction.mutate({ messageIds: [item.id], action: 'restore' }, {
                onSuccess: () => toast.success(t.mail.messageList.movedToInbox),
                onError: () => toast.error(t.mail.messageList.failedToMove),
              });
            }}>
              <Inbox className="h-4 w-4 mr-0.5" /> {t.mail.messageList.labelInbox}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => {
              markAsSpam.mutate(item.id, {
                onSuccess: () => toast.success(t.mail.messageList.markedAsSpam),
                onError: () => toast.error(t.mail.messageList.failedToMarkAsSpam),
              });
            }}>
              <AlertCircle className="h-4 w-4 mr-0.5" /> {t.mail.messageList.labelSpam}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => {
              trashMessage.mutate(item.id, {
                onSuccess: () => toast.success(t.mail.messageList.movedToTrashSingle),
                onError: () => toast.error(t.mail.messageList.failedToMove),
              });
            }}>
              <Trash2 className="h-4 w-4 mr-0.5" /> {t.mail.messageList.labelTrash}
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <Tag className="h-4 w-4 mr-2.5" />
            {t.mail.messageList.labelAs}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-48 max-h-64 overflow-y-auto">
            {userLabels.length > 0 ? userLabels.map((label) => {
              const isApplied = msgLabels.includes(label.name);
              return (
                <ContextMenuItem key={label.id} onClick={() => {
                  const action = isApplied
                    ? mailApi.messages.removeLabel(accountId, item.id, label.name)
                    : mailApi.messages.addLabel(accountId, item.id, label.name);
                  action.then(() => {
                    toast.success(isApplied ? t.mail.messageList.labelRemovedToast.replace('{name}', label.name) : t.mail.messageList.labelAddedToast.replace('{name}', label.name));
                    void queryClient.invalidateQueries({ queryKey: ['mail'] });
                  }).catch(() => toast.error(t.mail.messageList.failedToUpdateLabel));
                }}>
                  <span className="w-2 h-2 rounded-full mr-2 flex-shrink-0" style={{ backgroundColor: label.color || '#6b7280' }} />
                  <span className="flex-1">{label.name}</span>
                  {isApplied && <span className="text-xs text-muted-foreground ml-1">✓</span>}
                </ContextMenuItem>
              );
            }) : (
              <ContextMenuItem disabled>{t.mail.messageList.noLabels}</ContextMenuItem>
            )}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuItem onClick={() => {
          const isMuted = msgLabels.includes('muted');
          const action = isMuted
            ? mailApi.messages.removeLabel(accountId, item.id, 'muted')
            : mailApi.messages.addLabel(accountId, item.id, 'muted');
          action.then(() => {
            toast.success(isMuted ? t.mail.messageList.emailUnmuted : t.mail.messageList.emailMuted);
            void queryClient.invalidateQueries({ queryKey: ['mail'] });
          }).catch(() => toast.error(t.mail.messageList.failedToMute));
        }}>
          <BellOff className="h-4 w-4 mr-0.5" />
          {msgLabels.includes('muted') ? t.mail.messageList.unmute : t.mail.messageList.mute}
        </ContextMenuItem>

        <ContextMenuSeparator />

        {/* Star / Pin */}
        <ContextMenuItem onClick={() => toggleMessageStar(item)}>
          <Star className={cn('h-4 w-4 mr-0.5', starred && 'text-yellow-500 fill-yellow-500')} />
          {starred ? t.mail.messageList.unstar : t.mail.messageList.star}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => toggleMessagePin(item)}>
          <Pin className={cn('h-4 w-4 mr-0.5', pinned && 'text-blue-500 fill-blue-500')} />
          {pinned ? t.mail.messageList.unpin : t.mail.messageList.pin}
        </ContextMenuItem>

        <ContextMenuSeparator />

        {/* Search / Open in new window */}
        <ContextMenuItem onClick={() => {
          const sender = item.email || item.name;
          setAppliedFilter((prev) => ({ ...prev, from: sender }));
          setDraftFilter((prev) => ({ ...prev, from: sender }));
          toast.success(t.mail.messageList.filteringEmailsFrom.replace('{sender}', sender));
        }}>
          <Search className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.findEmailsFromSender}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
          window.open(toPublicPath(itemMessageUrl), '_blank');
        }}>
          <ExternalLink className="h-4 w-4 mr-0.5" />
          {t.mail.messageList.openInNewWindow}
        </ContextMenuItem>
      </>
    );
  };

  // Mail filter popover content
  const updateDraft = (patch: Partial<MailFilter>) => setDraftFilter((prev) => ({ ...prev, ...patch }));
  const applyFilter = () => {
    setAppliedFilter(draftFilter);
    setFilterOpen(false);
  };
  const clearFilter = () => {
    setDraftFilter({});
    setAppliedFilter({});
  };

  // Enter in a filter text field applies the filter.
  const applyOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    applyFilter();
  };

  const filterRowClass = 'grid grid-cols-[96px_1fr] items-center gap-3';
  const filterLabelClass = 'text-sm text-muted-foreground';
  const draftActiveCount = countActiveFilters(draftFilter);

  const filterPopover = (
    <Popover
      open={filterOpen}
      onOpenChange={(open) => {
        // Sync the form to whatever is currently applied each time it opens.
        if (open) setDraftFilter(appliedFilter);
        setFilterOpen(open);
      }}
    >
      <PopoverTrigger asChild>
        <FilterButton count={activeFilterCount}>{t.mail.messageList.filter}</FilterButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[460px] p-4">
        <div className="space-y-3">
          <div className={filterRowClass}>
            <span className={filterLabelClass}>{t.mail.messageList.filterFromLabel}</span>
            <Input aria-label={t.mail.messageList.filterFromLabel} onKeyDown={applyOnEnter} value={draftFilter.from ?? ''} onChange={(e) => updateDraft({ from: e.target.value })} className="h-8 text-sm" />
          </div>
          <div className={filterRowClass}>
            <span className={filterLabelClass}>{t.mail.messageList.filterToLabel}</span>
            <Input aria-label={t.mail.messageList.filterToLabel} onKeyDown={applyOnEnter} value={draftFilter.to ?? ''} onChange={(e) => updateDraft({ to: e.target.value })} className="h-8 text-sm" />
          </div>
          <div className={filterRowClass}>
            <span className={filterLabelClass}>{t.mail.messageList.filterSubjectLabel}</span>
            <Input aria-label={t.mail.messageList.filterSubjectLabel} onKeyDown={applyOnEnter} value={draftFilter.subject ?? ''} onChange={(e) => updateDraft({ subject: e.target.value })} className="h-8 text-sm" />
          </div>
          <div className={filterRowClass}>
            <span className={filterLabelClass}>{t.mail.messageList.filterHasWords}</span>
            <Input aria-label={t.mail.messageList.filterHasWords} onKeyDown={applyOnEnter} value={draftFilter.hasWords ?? ''} onChange={(e) => updateDraft({ hasWords: e.target.value })} className="h-8 text-sm" />
          </div>
          <div className={filterRowClass}>
            <span className={filterLabelClass}>{t.mail.messageList.filterDoesntHave}</span>
            <Input aria-label={t.mail.messageList.filterDoesntHave} onKeyDown={applyOnEnter} value={draftFilter.doesntHave ?? ''} onChange={(e) => updateDraft({ doesntHave: e.target.value })} className="h-8 text-sm" />
          </div>

          {/* Size */}
          <div className={filterRowClass}>
            <span className={filterLabelClass}>{t.mail.messageList.filterSize}</span>
            <div className="flex items-center gap-2">
              <Select value={draftFilter.sizeOp ?? 'gt'} onValueChange={(v) => updateDraft({ sizeOp: v as MailFilterSizeOp })}>
                <SelectTrigger className="h-8 text-sm flex-1" aria-label={t.mail.a11y.sizeComparison}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="gt">{t.mail.messageList.filterSizeGreater}</SelectItem>
                  <SelectItem value="lt">{t.mail.messageList.filterSizeLess}</SelectItem>
                </SelectContent>
              </Select>
              <Input aria-label={t.mail.messageList.filterSize}
                onKeyDown={applyOnEnter}
                type="number"
                min={0}
                value={draftFilter.sizeValue ?? ''}
                onChange={(e) => updateDraft({ sizeValue: e.target.value })}
                className="h-8 text-sm w-20"
              />
              <Select value={draftFilter.sizeUnit ?? 'mb'} onValueChange={(v) => updateDraft({ sizeUnit: v as MailFilterSizeUnit })}>
                <SelectTrigger className="h-8 text-sm w-[88px]" aria-label={t.mail.a11y.sizeUnit}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="mb">{t.mail.messageList.filterSizeMB}</SelectItem>
                  <SelectItem value="kb">{t.mail.messageList.filterSizeKB}</SelectItem>
                  <SelectItem value="bytes">{t.mail.messageList.filterSizeBytes}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Date within */}
          <div className={filterRowClass}>
            <span className={filterLabelClass}>{t.mail.messageList.filterDateWithin}</span>
            <div className="flex items-center gap-2">
              <Select value={draftFilter.dateWithin ?? '1d'} onValueChange={(v) => updateDraft({ dateWithin: v as MailFilterDateWithin })}>
                <SelectTrigger className="h-8 text-sm flex-1" aria-label={t.mail.messageList.filterDateWithin}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1d">{t.mail.messageList.filterWithin1Day}</SelectItem>
                  <SelectItem value="3d">{t.mail.messageList.filterWithin3Days}</SelectItem>
                  <SelectItem value="1w">{t.mail.messageList.filterWithin1Week}</SelectItem>
                  <SelectItem value="2w">{t.mail.messageList.filterWithin2Weeks}</SelectItem>
                  <SelectItem value="1m">{t.mail.messageList.filterWithin1Month}</SelectItem>
                  <SelectItem value="2m">{t.mail.messageList.filterWithin2Months}</SelectItem>
                  <SelectItem value="6m">{t.mail.messageList.filterWithin6Months}</SelectItem>
                  <SelectItem value="1y">{t.mail.messageList.filterWithin1Year}</SelectItem>
                </SelectContent>
              </Select>
              <div className="relative flex flex-1">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className={cn(
                        'h-8 flex-1 justify-start text-sm gap-2 font-normal',
                        draftFilter.dateWithinDate ? 'pr-8 text-foreground' : 'text-muted-foreground'
                      )}
                    >
                      <CalendarIcon className="h-3.5 w-3.5 shrink-0" />
                      {draftFilter.dateWithinDate ? formatLocalized(draftFilter.dateWithinDate, 'PP') : t.mail.messageList.filterDatePlaceholder}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={draftFilter.dateWithinDate}
                      onSelect={(date) => updateDraft({ dateWithinDate: date || undefined })}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
                {draftFilter.dateWithinDate && (
                  <button
                    type="button"
                    aria-label={t.common.ui.form.clear}
                    onClick={() => updateDraft({ dateWithinDate: undefined })}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded-sm hover:bg-accent"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Has attachment */}
          <div className="flex items-center gap-2 pt-1">
            <Checkbox
              id="mail-filter-has-attachment"
              checked={!!draftFilter.hasAttachment}
              onCheckedChange={(checked) => updateDraft({ hasAttachment: checked === true })}
            />
            <label htmlFor="mail-filter-has-attachment" className="text-sm cursor-pointer select-none">
              {t.mail.messageList.filterHasAttachment}
            </label>
          </div>
        </div>

        <Separator className="my-5" />

        <div className="flex items-center justify-end gap-2">
          {canMarkFolderRead(folder) ? (
            <Button
              variant="outline"
              size="sm"
              className="mr-auto h-8 text-sm text-muted-foreground"
              onClick={() => {
                setFilterOpen(false);
                setMarkAllReadOpen(true);
              }}
            >
              {t.mail.messageList.markAllAsRead}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-sm text-muted-foreground"
            disabled={draftActiveCount === 0 && activeFilterCount === 0}
            onClick={clearFilter}
          >
            {t.mail.messageList.clearAllFilters}
          </Button>
          <Button size="sm" className="h-8 text-sm" onClick={applyFilter}>
            {t.mail.messageList.filterSearch}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );

  // "Mark all as read" acts on the whole folder, not just the loaded page: the
  // confirm dialog names the folder so that is clear before anything changes.
  const folderSlug = folder.toLowerCase();
  const systemFolderKey = SYSTEM_FOLDER_NAME_KEYS[folderSlug as keyof typeof SYSTEM_FOLDER_NAME_KEYS];
  const folderName = systemFolderKey
    ? t.mail.sidebar[systemFolderKey]
    : (mailLabels.find((l) => l.name.toLowerCase() === folderSlug)?.name ?? folder);
  const markAllRead = async () => {
    try {
      const result = await markFolderAsRead.mutateAsync({
        labelSlug: folder,
        accountId: isUnified ? undefined : accountId,
      });
      const message = result.updatedCount > 0
        ? t.mail.messageList.markedAllAsRead
        : t.mail.messageList.nothingToMarkAsRead;
      toast.success(message.replace('{folder}', folderName));
      setMarkAllReadOpen(false);
    } catch {
      toast.error(t.mail.messageList.failedToMarkAllAsRead);
    }
  };
  // Handle label drag-and-drop from sidebar onto a thread row
  const handleThreadLabelDrop = (item: ConversationItem, labelData: { name: string; accountIds?: string[] }) => {
    const thread = threadMap.get(item.id);
    if (!thread) return;
    const threadAccountId = (isUnified && thread.accountId) ? thread.accountId : accountId;

    // In unified mode, prevent cross-account labeling
    if (isUnified && labelData.accountIds?.length && !labelData.accountIds.includes(threadAccountId)) {
      toast.error(t.mail.messageList.labelNotOnAccount);
      return;
    }

    // Skip if label already applied
    if (thread.labels?.includes(labelData.name)) {
      toast.info(t.mail.messageList.labelAlreadyApplied.replace('{name}', labelData.name));
      return;
    }

    onThreadLabelUpdate?.(thread.threadId, labelData.name, 'add');
    updateThreadLabels.mutate(
      { accountId: threadAccountId, threadId: thread.threadId, labelName: labelData.name, action: 'add' },
      {
        onSuccess: () => toast.success(t.mail.messageList.labelAddedToast.replace('{name}', labelData.name)),
        onError: () => {
          onThreadLabelUpdate?.(thread.threadId, labelData.name, 'remove');
          toast.error(t.mail.messageList.failedToAddLabel);
        },
      }
    );
  };

  // Handle label drag-and-drop from sidebar onto an individual message row
  const handleMessageLabelDrop = (item: ConversationItem, labelData: { name: string }) => {
    // Individual message mode — not unified, so accountId is always the current one
    if (item.labels?.includes(labelData.name)) {
      toast.info(t.mail.messageList.labelAlreadyApplied.replace('{name}', labelData.name));
      return;
    }

    mailApi.messages
      .addLabel(accountId, item.id, labelData.name)
      .then(() => {
        toast.success(t.mail.messageList.labelAddedToast.replace('{name}', labelData.name));
        void queryClient.invalidateQueries({ queryKey: ['mail'] });
      })
      .catch(() => toast.error(t.mail.messageList.failedToAddLabel));
  };

  // Handle label drag-and-drop from sidebar onto email rows
  const handleLabelDrop = displayMode === 'threads' ? handleThreadLabelDrop : handleMessageLabelDrop;

  return (
    <>
    <ConversationList
      items={items}
      // The unread dot and bold sender already mark unread mail.
      hideUnreadCount
      avatarInitials={1}
      selectedId={getSelectedId()}
      getItemUrl={getItemUrl}
      filterContent={filterPopover}
      actionLabel={t.mail.messageList.compose}
      onAction={() => {
        // Pass the current URL as returnUrl so the compose X button takes the
        // user back to the email they had open (instead of the empty
        // "Select a message" state).
        const base = isUnified
          ? `/weldmail/unified/${folder}/compose`
          : `/weldmail/${accountId}/${folder}/compose`;
        const ret = encodeURIComponent(currentMailHref());
        router.push(`${base}?returnUrl=${ret}`);
      }}
      onSearchChange={onServerFilterChange ? setSearchQuery : undefined}
      isPinned={isItemPinned}
      onTogglePin={(id) => {
        if (displayMode === 'threads') {
          const thread = threadMap.get(id);
          if (thread) toggleThreadPin(thread);
        } else {
          const item = items.find((i) => i.id === id);
          if (item) toggleMessagePin(item);
        }
      }}
      onToggleStar={(id) => {
        if (displayMode === 'threads') {
          const thread = threadMap.get(id);
          if (thread) toggleThreadStar(thread);
        } else {
          const item = items.find((i) => i.id === id);
          if (item) toggleMessageStar(item);
        }
      }}
      contextMenuItems={displayMode === 'threads' ? getThreadContextMenu : getMessageContextMenu}
      onLabelDrop={handleLabelDrop}
      error={error}
      onRetry={onRetry}
      totalCount={totalCount}
      isLoading={isLoading}
      footer={
        hasNextPage ? (
          <div
            ref={loadMoreSentinelRef}
            className="flex items-center justify-center py-4 text-xs text-muted-foreground"
          >
            {isFetchingNextPage && (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-2" />
                {t.mail.messageList.loadingMore}
              </>
            )}
          </div>
        ) : null
      }
      emptyMessage={displayMode === 'threads' ? t.mail.messageList.noConversationsFound : t.mail.messageList.noMessagesFound}
    />
    <AddMailTaskDialog draft={taskDraft} onClose={() => setTaskDraft(null)} />
    {cancelScheduled.dialog}
    <ConfirmDialog
      open={markAllReadOpen}
      onOpenChange={setMarkAllReadOpen}
      title={t.mail.messageList.markAllAsReadTitle}
      description={(isUnified
        ? t.mail.messageList.markAllAsReadUnifiedDescription
        : t.mail.messageList.markAllAsReadDescription
      ).replace('{folder}', folderName)}
      confirmLabel={t.mail.messageList.markAllAsRead}
      cancelLabel={t.common.actions.cancel}
      onConfirm={markAllRead}
    />
    </>
  );
}
