import { useLayoutEffect, useRef, useState, useMemo, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { useAuth } from '@/lib/auth';
import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import { MemberAvatar } from '@/components/member-avatar';
import { ReactionBar } from './reaction-bar';
import { MessageActions } from './message-actions';
import { MessageContextMenu } from './message-context-menu';
import { FilePreview } from './file-preview';
import { cn } from '@/lib/utils';
import { Link } from '@tanstack/react-router';
import { Link as HrefLink } from '@/lib/router';
import {
  Pin,
  Phone,
  PhoneMissed,
  Video,
  CornerUpRight,
  Hash,
  Lock,
  Bot,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { useChatContext } from './chat-context';
import { useWeldChatCallOptional } from '@/contexts/weldchat-call-context';
import { messagePreviewText, type InlineFileRenderer } from '../lib/render-message-content';
import { renderMessageBlocks } from '../lib/render-message-blocks';
import { MessageApprovals } from './message-approvals';
import { MessagePoll } from './message-poll';
import { MessageVisuals } from './message-visuals';
import { MessageWeldMergeCard } from './message-weldmerge-card';
import { fileTokenIds } from '../lib/render-tokens';
import { isPinNotice, isSystemNotice, matchSystemNotice } from '../lib/system-notice';
import type { CallSummary } from '../lib/call-history';
import { getRecordChatTypeInfo } from '../lib/record-chat-types';
import { MessageQuestionBar } from '@/components/accounting/questions/question-status';
import type { ChatMessage } from '@/hooks/queries/use-weldchat-queries';
import type { ChatAttachment, ChatClipAttachment } from '@weldsuite/db/schema';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';
import { plural } from '@/lib/i18n/plural';

type MessageFile = ChatAttachment | ChatClipAttachment;
/** The attachment shape `FilePreview` reads (real rows always carry the full upload shape). */
type PreviewAttachment = { id: string; fileName: string; fileSize: number; mimeType: string; url: string; thumbnailUrl?: string };

const NO_FILES: MessageFile[] = [];

/** Whether a message mentions the user, by name or with @everyone. */
function mentionsUser(content: string | null | undefined, userId: string | null | undefined): boolean {
  if (!userId || !content) return false;
  return content.includes(`<@${userId}>`) || content.includes('<@everyone>');
}

/**
 * A message body rendered with the files its text places inline
 * (`<@file:id>`, an image pasted mid-sentence), plus the files it doesn't
 * place, for the gallery under the text. Memoised: parsing is not free, so it
 * runs once per content/attachments/member-map change, not on every row render.
 * Lists, headings, quotes, code and paragraphs render as markdown blocks.
 */
function useMessageBody(
  content: string | null | undefined,
  attachments: MessageFile[],
  membersMap: Map<string, string> | undefined,
  channelId: string,
  messageId: string,
): { body: ReactNode; gallery: MessageFile[] } {
  return useMemo(() => {
    const byId = new Map(attachments.map((att) => [att.id, att]));
    const files: InlineFileRenderer = {
      render: (attachmentId, key) => {
        const att = byId.get(attachmentId);
        if (!att) return null;
        return (
          <span key={key} className="inline-block align-bottom max-w-full my-1 mr-1">
            <FilePreview attachment={att as unknown as PreviewAttachment} channelId={channelId} messageId={messageId} />
          </span>
        );
      },
    };
    const placed = new Set(content ? fileTokenIds(content) : []);
    return {
      body: content ? renderMessageBlocks(content, membersMap, files) : null,
      gallery: attachments.filter((att) => !placed.has(att.id)),
    };
  }, [content, attachments, membersMap, channelId, messageId]);
}

interface ReadByUser {
  userId: string;
  userName: string;
  userAvatar?: string;
}

interface ForwardedFromInfo {
  messageId: string;
  channelId: string;
  channelName: string;
  channelType: 'public' | 'private' | 'dm';
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  content: string;
  htmlContent?: string;
  createdAt: string;
  attachments?: Array<ChatAttachment | ChatClipAttachment>;
}

function forwardedChannelIcon(channelType: ForwardedFromInfo['channelType']): LucideIcon | null {
  if (channelType === 'private') return Lock;
  if (channelType === 'dm') return null;
  return Hash;
}

function ForwardedMessage({
  forwardedFrom,
  channelId,
  parentMessageId,
  membersMap,
}: Readonly<{
  forwardedFrom: ForwardedFromInfo;
  channelId: string;
  parentMessageId: string;
  membersMap?: Map<string, string>;
}>) {
  const { t } = useI18n();
  const ChannelIcon = forwardedChannelIcon(forwardedFrom.channelType);
  const { body: renderedForwarded, gallery: forwardedGallery } = useMessageBody(
    forwardedFrom.content,
    forwardedFrom.attachments ?? NO_FILES,
    membersMap,
    channelId,
    parentMessageId,
  );
  const sourceTime = new Date(forwardedFrom.createdAt).toLocaleString(getIntlLocale(getLocale()));

  return (
    <div className="mt-1.5 border-l-2 border-muted-foreground/25 pl-2.5 py-0.5">
      <div className="flex items-center gap-1 text-xs text-muted-foreground mb-1">
        <CornerUpRight className="h-3 w-3" />
        <span>{t.weldchat.messageItem.forwardedFrom}</span>
        {ChannelIcon && <ChannelIcon className="h-3 w-3" />}
        <span className="font-medium">
          {forwardedFrom.channelType === 'dm' ? t.weldchat.messageItem.aDirectMessage : forwardedFrom.channelName}
        </span>
      </div>
      <div className="flex items-start gap-2">
        <MemberAvatar
          userId={forwardedFrom.authorId}
          name={forwardedFrom.authorName}
          picture={forwardedFrom.authorAvatar}
          className="h-5 w-5 flex-shrink-0 mt-0.5"
          fallbackClassName="text-[9px]"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-xs font-semibold">{forwardedFrom.authorName}</span>
            <span className="text-[11px] text-muted-foreground" title={sourceTime}>
              {sourceTime}
            </span>
          </div>
          <div className="text-sm whitespace-pre-wrap break-words">
            {renderedForwarded}
          </div>
          {forwardedGallery.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-2">
              {forwardedGallery.map((att) => (
                <FilePreview
                  key={att.id}
                  attachment={att as unknown as PreviewAttachment}
                  channelId={channelId}
                  messageId={parentMessageId}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Message row as this component reads it — the shared `ChatMessage` cache
 * shape, extended with the fields the index signature would otherwise widen
 * to `unknown` (agent authorship, edit/pin state, forwarding, channel name). */
export interface MessageItemMessage extends ChatMessage {
  authorType?: string;
  isEdited?: boolean;
  isPinned?: boolean;
  channelName?: string;
  forwardedFrom?: ForwardedFromInfo;
}

/** A real avatar image, as opposed to an agent's emoji icon. */
function isImageUrl(avatar: string | null | undefined): avatar is string {
  return !!avatar && /^(https?:|data:|blob:|\/)/.test(avatar);
}

/** From the middle of the avatar; on your side, mirrored from the bubble's right. */
const REFERENCE_LINE_INDENT: Record<RowLayout, string> = {
  mine: 'flex-row-reverse mr-3',
  theirs: 'ml-[13px]',
  theirsBare: 'ml-3',
};

/**
 * The line above a message that ties it to what it answers: a curved
 * connector, an optional 16px lead (the replied-to author's avatar) and a
 * short description. Replies and comments on a sheet, document or board share
 * it, so they read the same way.
 */
function ReferenceLine({
  lead,
  children,
  testId,
  layout = 'theirs',
}: Readonly<{ lead?: ReactNode; children: ReactNode; testId?: string; layout?: RowLayout }>) {
  const mine = layout === 'mine';
  return (
    <div
      data-testid={testId}
      className={cn(
        'flex items-center gap-1.5 mb-0.5 text-xs text-muted-foreground',
        REFERENCE_LINE_INDENT[layout],
      )}
    >
      <div
        className={cn(
          'w-[22px] h-3 shrink-0 border-t-2 border-muted-foreground/40',
          mine ? 'border-r-2 rounded-tr-md' : 'border-l-2 rounded-tl-md',
        )}
      />
      <div className="flex min-w-0 items-center gap-1.5 -translate-y-[4px]">
        {lead}
        {children}
      </div>
    </div>
  );
}

/**
 * "Comment on {place}" with the place in bold, like the author's name on a
 * reply. With `href` it is a link to the record (the board, sheet or document)
 * in its own app.
 */
/** When a thread's last reply came in: the time today, else the day ("21:45", "20 Nov"). */
function lastReplyLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(getIntlLocale(getLocale()), { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(getIntlLocale(getLocale()), { day: 'numeric', month: 'short' });
}

/**
 * "N replies · 21:45" under a message, hooked to it by a curved line: opens
 * its thread in the side panel beside the conversation (`onOpen`), or
 * without `onOpen` goes to the thread's own page.
 */
function ThreadIndicator({
  channelId,
  messageId,
  onOpen,
  lastReplyAt,
  children,
}: Readonly<{
  channelId: string;
  messageId: string;
  onOpen?: () => void;
  /** When the last reply came in, shown after the count. */
  lastReplyAt?: string | null;
  children: ReactNode;
}>) {
  const last = lastReplyLabel(lastReplyAt);
  // The count sits between message text (14px) and a timestamp (12px); the
  // time is small, like a message's.
  const className = 'group/thread mt-1 flex w-fit items-center gap-1.5 text-[12px]';
  const content = (
    <>
      {/* The line from the message down to its replies. */}
      <span
        aria-hidden
        className="-mt-2 h-3 w-3.5 shrink-0 rounded-bl-[7px] border-b-[1.5px] border-l-[1.5px] border-muted-foreground/40 transition-colors group-hover/thread:border-muted-foreground/70"
      />
      <span className="font-medium text-primary group-hover/thread:underline">{children}</span>
      {last && (
        <span className="text-[11px] text-muted-foreground" title={formatFullTime(lastReplyAt ?? undefined)}>
          · {last}
        </span>
      )}
    </>
  );
  if (onOpen) {
    return (
      <button type="button" data-testid="chat-thread-indicator" onClick={onOpen} className={className}>
        {content}
      </button>
    );
  }
  return (
    <Link
      data-testid="chat-thread-indicator"
      to="/weldchat/$channelId/thread/$messageId"
      params={{ channelId, messageId }}
      className={className}
    >
      {content}
    </Link>
  );
}

function CommentPlaceText({ template, place, href }: Readonly<{ template: string; place: string; href?: string }>) {
  const [before = '', after = ''] = template.split('{place}');
  const text = (
    <>
      {before}
      <span className="font-semibold text-foreground/70 group-hover/comment:text-foreground">{place}</span>
      {after}
    </>
  );
  if (!href) return <span className="truncate max-w-[420px]">{text}</span>;
  return (
    <HrefLink
      href={href}
      data-testid="chat-message-comment-link"
      className="group/comment truncate max-w-[420px] rounded-sm hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
    >
      {text}
    </HrefLink>
  );
}

/** Minimal shape needed to render the "replying to" reference line. */
interface ReplyToMessagePreview {
  authorId?: string | null;
  authorAvatar?: string | null;
  authorName?: string;
  content?: string;
}

interface MessageItemProps {
  message: MessageItemMessage;
  compact?: boolean;
  /**
   * The last of its author's run (the next message doesn't continue it): the
   * avatar sits beside this one. Defaults to true.
   */
  groupEnd?: boolean;
  /**
   * Off in a one-on-one chat: others' bubbles then start at the edge, with no
   * avatar and no name line, as in the mobile apps.
   */
  showsAuthor?: boolean;
  showChannel?: boolean;
  channelId?: string;
  /** Map of userId → display name for resolving mention badges */
  membersMap?: Map<string, string>;
  /** The parent message being replied to */
  replyToMessage?: ReplyToMessagePreview;
  /** Users who have read this message */
  readBy?: ReadByUser[];
  /** Whether this message is the start of the call that is live in this channel */
  hasActiveCall?: boolean;
  /** The id of that live call, so its notice can offer Join */
  activeCallId?: string;
  /** The call this notice stands for (its start and end folded into one row), when it is a call notice */
  call?: CallSummary;
  /** The record this chat belongs to (a board, sheet or document), for its comment threads */
  record?: CommentRecord;
}

/** The record a record chat belongs to: its type ('board', 'sheet', …) and current title. */
export interface CommentRecord {
  type: string;
  /** The record's id, to link to it; absent when unknown. */
  id?: string;
  title: string;
}

/** Where a record opens in its own app (`/weldboard/<id>`), if it has a page. */
function recordHref(record: CommentRecord | undefined): string | undefined {
  if (!record?.id) return undefined;
  return getRecordChatTypeInfo(record.type)?.href?.(record.id);
}

/**
 * Where a comment thread's first message is in its record, from
 * `metadata.anchor` (ADR CHAT-007): the cell ("Sheet1!B7"), the text it is
 * about, or the board element. A comment on the board itself has no label and
 * shows the board's title. Null for any other message.
 *
 * `legacyBoardLabel`: the board's own "On the board" placeholder, which board
 * comments were saved with before; it is shown as the title too. Read only
 * for a board's chat.
 */
function commentPlace(message: MessageItemMessage, record: CommentRecord | undefined, legacyBoardLabel: () => string): string | null {
  const anchor = (message.metadata as { anchor?: { label?: unknown; quote?: unknown } } | null | undefined)?.anchor;
  if (!anchor || message.parentId) return null;
  const label = typeof anchor.label === 'string' ? anchor.label : '';
  const isBoardPlaceholder = record?.type === 'board' && label === legacyBoardLabel();
  if (label && !isBoardPlaceholder) return label;
  if (typeof anchor.quote === 'string' && anchor.quote) return `“${anchor.quote}”`;
  return record?.title || label || null;
}

function shortTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString(getIntlLocale(getLocale()), { hour: 'numeric', minute: '2-digit' });
}

function formatFullTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(getIntlLocale(getLocale()));
}

/** Derives the icon of a non-call system message from its text. */
function systemIcon(lowerText: string): LucideIcon | null {
  if (lowerText.includes('pinned')) return Pin;
  if (lowerText.includes('video call')) return Video; // i18n-ignore: matches stored system-message text
  if (lowerText.includes('call')) return Phone;
  return null;
}

/*
 * A message as the WeldChat mobile apps draw it (`MessageMetrics` in
 * apps/ios/Apps/WeldChat/Sources/Channel/MessageRow.swift and
 * apps/android/.../ui/channel/MessageViews.kt): a bubble with 24px corners
 * and one flat colour; yours light blue on the right, its bottom right corner
 * sharp; everyone else's grey on the left, its bottom left corner sharp (and
 * its top left one after the first of a run), their 28px avatar beside the
 * last bubble of a run and their name inside the first. The text is 15px on
 * 24px lines (1px under the apps' 16px), the time 11px in the bubble's bottom
 * right corner.
 */

/** The avatar beside others' bubbles: 28px, its corners 3px rounder than the platform's 32%. */
const AVATAR_CLASS = 'h-7 w-7 rounded-[12px]';

/** A bubble: 24px corners, the text 16px in from its sides. */
const BUBBLE_BASE = 'relative w-fit max-w-full rounded-[24px] px-4';
const BUBBLE_PADDING_X = 16;
const BUBBLE_OWN = 'bg-[#DBEAFE] rounded-br-[6px] dark:bg-[#1E3A5F]';
const BUBBLE_THEIRS = 'bg-[#F0F0F0] rounded-bl-[6px] dark:bg-[#2A2C30]';
/** After the first of someone else's run: its top left corner sharp as well. */
const BUBBLE_CONTINUES_RUN = 'rounded-tl-[6px]';
const TIME_OWN = 'text-[#1E3A5F]/55 dark:text-[#BFDBFE]/60';
/** The text's line height, and the room kept free for the time after the last line (a gap and the time). */
const TEXT_LINE = 24;
const TIME_GAP = 9;

/** Where a row's bubbles go: yours on the right; others' after their avatar, or at the edge in a one-on-one chat. */
type RowLayout = 'mine' | 'theirs' | 'theirsBare';

function rowLayout(mine: boolean, showsAuthor: boolean): RowLayout {
  if (mine) return 'mine';
  return showsAuthor ? 'theirs' : 'theirsBare';
}

/** Yours: by you, as a person (an agent's or a workflow's message never is). */
function isOwnMessage(message: MessageItemMessage, userId: string | null | undefined): boolean {
  return !!userId && message.authorType !== 'agent' && message.authorType !== 'system' && message.authorId === userId;
}

/**
 * Where a bubble's time goes, as the mobile apps place it: after the last
 * line when the text runs over more than one line and the time fits there,
 * else in the corner under the text. Returns the width the text then needs
 * (its last line and the time), or null for the corner.
 */
function useTimeBeside(
  textRef: RefObject<HTMLDivElement | null>,
  timeRef: RefObject<HTMLSpanElement | null>,
  content: unknown,
): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const text = textRef.current;
    const time = timeRef.current;
    const column = text?.parentElement?.parentElement;
    // Without layout (jsdom has no range rects), the time stays in the corner.
    const canMeasure = typeof ResizeObserver !== 'undefined' && typeof Range.prototype.getClientRects === 'function';
    if (!text || !time || !column || !canMeasure) return;
    const measure = () => {
      const box = text.getBoundingClientRect();
      const range = document.createRange();
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      let last: DOMRect | null = null;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        const rects = range.getClientRects();
        if (rects.length > 0) last = rects[rects.length - 1];
      }
      // One line, or something under the last line of text (a file, a
      // blank line): the corner.
      if (!last || last.top - box.top < TEXT_LINE / 2 || box.bottom - last.bottom > TEXT_LINE / 2) {
        setWidth(null);
        return;
      }
      const needed = last.right - box.left + time.getBoundingClientRect().width + TIME_GAP;
      setWidth(needed <= column.clientWidth - BUBBLE_PADDING_X * 2 ? Math.ceil(needed) : null);
    };
    measure();
    // The column's width, and the text's own size (it wraps anew when a font
    // loads): either can move the last line.
    const observer = new ResizeObserver(measure);
    observer.observe(column);
    observer.observe(text);
    return () => observer.disconnect();
  }, [textRef, timeRef, content]);
  return width;
}

/** A message's bubble: the author's line (others' first of a run), the text, and the time in its corner. */
function MessageBubble({
  mine,
  continuesRun,
  header,
  time,
  fullTime,
  content,
  testId,
  children,
}: Readonly<{
  mine: boolean;
  continuesRun?: boolean;
  header?: ReactNode;
  time: string;
  fullTime: string;
  /** What the text is made of: the time's place is measured again when it changes. */
  content: unknown;
  testId?: string;
  children: ReactNode;
}>) {
  const textRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const besideWidth = useTimeBeside(textRef, timeRef, content);
  const beside = besideWidth !== null;
  return (
    <div
      className={cn(
        BUBBLE_BASE,
        mine ? BUBBLE_OWN : BUBBLE_THEIRS,
        !mine && continuesRun && BUBBLE_CONTINUES_RUN,
        // 14px over and under a line, as the apps' bubble: one line of text
        // and the time under it make a 56px bubble; the author's line sits
        // nearer the top.
        header ? 'pt-[9px]' : 'pt-3',
        beside || !time ? 'pb-3' : 'pb-[7px]',
      )}
    >
      {header && <div className="mb-0.5">{header}</div>}
      <div
        ref={textRef}
        data-testid={testId}
        className="text-[15px] leading-6 text-foreground whitespace-pre-wrap break-words"
        style={beside ? { minWidth: besideWidth } : undefined}
      >
        {children}
      </div>
      {time && (
        <span
          className={cn(
            'block whitespace-nowrap text-right text-[11px] leading-[13px]',
            mine ? TIME_OWN : 'text-muted-foreground',
            beside && 'absolute bottom-[7px] right-4',
          )}
        >
          {/* Measured for the room it needs: the line under the text is as wide as the bubble. */}
          <span ref={timeRef} title={fullTime}>
            {time}
          </span>
        </span>
      )}
    </div>
  );
}

/**
 * A row's bubble and what hangs under it, on its side. Others' get the
 * avatar column: the avatar level with the bottom of the bubble (of the
 * files, for a message of only files), kept free on the rows before it.
 * 24px stays free on the other side, so a bubble shows which side it is on.
 */
function MessageRowFrame({
  layout,
  avatar,
  first,
  rest,
}: Readonly<{ layout: RowLayout; avatar?: ReactNode; first: ReactNode; rest?: ReactNode }>) {
  if (layout === 'theirs') {
    return (
      <div className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-[5px] pr-6">
        <div className="col-start-1 row-start-1 self-end">{avatar}</div>
        <div className="col-start-2 row-start-1 min-w-0">{first}</div>
        {rest && <div className="col-start-2 row-start-2 flex min-w-0 flex-col *:mt-1">{rest}</div>}
      </div>
    );
  }
  const end = layout === 'mine';
  return (
    <div className={cn('flex min-w-0 flex-col', end ? 'items-end pl-6' : 'items-start pr-6')}>
      {first}
      {rest && <div className={cn('flex w-full min-w-0 flex-col *:mt-1', end && 'items-end')}>{rest}</div>}
    </div>
  );
}

/** A message's author name. Hovering the avatar underlines it too: both open the same profile. */
const AUTHOR_NAME_CLASS =
  'h-auto px-0 py-0 font-semibold text-sm hover:underline group-has-[[data-author-avatar]:hover]/message:underline focus:outline-none focus-visible:underline hover:bg-transparent';

type CallRowState = 'live' | 'started' | 'answered' | 'noAnswer' | 'declined' | 'missed';

/**
 * A WeldChat call rings until someone picks up and ends when nobody does or
 * it is declined (as on WhatsApp, not Discord, where the caller waits in the
 * call): an unanswered call never ran. The caller sees there was no answer;
 * the people it rang, that they missed it.
 */
function callRowState(call: CallSummary, isLive: boolean, isMine: boolean): CallRowState {
  if (isLive) return 'live';
  if (!call.outcome) return 'started';
  if (call.outcome === 'answered') return 'answered';
  if (call.outcome === 'declined') return 'declined';
  return isMine ? 'noAnswer' : 'missed';
}

/** As the mobile apps: green for a call that ran, grey for one that didn't connect, red for a missed one. */
const CALL_ICON_COLOR: Record<CallRowState, string> = {
  live: 'text-[#16A34A] dark:text-[#4ADE80]',
  started: 'text-[#16A34A] dark:text-[#4ADE80]',
  answered: 'text-[#16A34A] dark:text-[#4ADE80]',
  noAnswer: 'text-muted-foreground',
  declined: 'text-muted-foreground',
  missed: 'text-[#DC2626] dark:text-[#F87171]',
};

/** Drawn filled, as the mobile apps: the missed phone for a call you missed, else the call's kind. */
function callRowIcon(state: CallRowState, video: boolean): LucideIcon {
  if (state === 'missed') return PhoneMissed;
  return video ? Video : Phone;
}

type CallHistoryStrings = ReturnType<typeof useI18n>['t']['weldchat']['callHistory'];
type FormatFn = ReturnType<typeof useI18n>['format'];

/** How long a call took in seconds: talk time, else from its start to its end. */
function callSeconds(call: CallSummary): number | undefined {
  if (call.duration) return call.duration;
  if (call.endOnly || !call.startedAt || !call.endedAt) return call.duration;
  const ms = Date.parse(call.endedAt) - Date.parse(call.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : call.duration;
}

/** "a few seconds", "a minute", "12 minutes", "an hour", "3 hours". */
function lastedText(tc: CallHistoryStrings, format: FormatFn, seconds: number): string {
  if (seconds < 45) return tc.lastedSeconds;
  if (seconds < 90) return tc.lastedMinute;
  const minutes = Math.round(seconds / 60);
  if (minutes < 45) return format(tc.lastedMinutes, { count: minutes });
  if (minutes < 90) return tc.lastedHour;
  return format(tc.lastedHours, { count: Math.round(minutes / 60) });
}

/** The call's first line: "Missed call" for a call you missed, else its kind. */
function callRowTitle(tc: CallHistoryStrings, state: CallRowState, video: boolean): string {
  if (state === 'missed') return tc.missedCall;
  return video ? tc.videoCall : tc.voiceCall;
}

/** What the line under it starts with, before the time: why it didn't run, or that it still is. */
function callRowStatus(tc: CallHistoryStrings, state: CallRowState): string | null {
  if (state === 'noAnswer') return tc.noAnswer;
  if (state === 'declined') return tc.declined;
  if (state === 'live') return tc.ongoing;
  return null;
}

/**
 * Who a notice is drawn as: the person it is about (the caller, who pinned),
 * as beside their messages. Gives the avatar's message, what opens their
 * profile, the row's layout and the name line for the top of the bubble
 * (null in your own row, a one-on-one chat, or under an earlier message from
 * them when `compact`).
 */
function useNoticeAuthor({
  message,
  authorId,
  authorName,
  mine,
  showsAuthor = true,
  compact,
}: Readonly<{
  message: MessageItemMessage;
  authorId?: string | null;
  authorName: string;
  mine: boolean;
  showsAuthor?: boolean;
  compact?: boolean;
}>) {
  const { openUserProfile } = useChatContext();
  // Posted under that person; drawn as them, never as a workflow.
  const author: MessageItemMessage = { ...message, authorType: 'user', authorId: authorId ?? undefined, authorName };
  const openAuthor = () => {
    if (authorId) openUserProfile(authorId);
  };
  const layout = rowLayout(mine, showsAuthor);
  const header =
    layout === 'theirs' && !compact ? (
      <Button type="button" variant="ghost" onClick={openAuthor} className={AUTHOR_NAME_CLASS}>
        {authorName}
      </Button>
    ) : null;
  return { author, openAuthor, layout, header };
}

type NoticeAuthor = ReturnType<typeof useNoticeAuthor>;

/** A notice's row: its bubble (the children) on that person's side, their avatar beside it. */
function NoticeRow({
  message,
  notice,
  compact,
  groupEnd,
  children,
  ...rowProps
}: Readonly<
  Omit<ComponentProps<'div'>, 'className'> & {
    message: MessageItemMessage;
    notice: NoticeAuthor;
    compact?: boolean;
    groupEnd?: boolean;
  }
>) {
  return (
    <div
      data-message-id={message.id}
      {...rowProps}
      className={cn(
        'group group/message relative border-l-2 border-l-transparent px-2 transition-colors hover:bg-muted/50',
        compact ? 'pt-[3px]' : 'pt-[10px]',
      )}
    >
      <MessageRowFrame
        layout={notice.layout}
        avatar={(groupEnd ?? true) ? <MessageAvatar message={notice.author} onAuthorClick={notice.openAuthor} /> : null}
        first={children}
      />
    </div>
  );
}

/**
 * A call as the mobile apps draw one: a bubble on the caller's side with the
 * call's icon in a circle, the kind of call, and under it the time and how
 * long it lasted; Join call while it runs and you're not in it.
 */
function CallBubble({
  mine,
  continuesRun,
  header,
  icon: Icon,
  iconClassName,
  title,
  detail,
  fullTime,
  action,
}: Readonly<{
  mine: boolean;
  continuesRun?: boolean;
  header?: ReactNode;
  icon: LucideIcon;
  iconClassName: string;
  title: string;
  detail: string;
  fullTime: string;
  action?: ReactNode;
}>) {
  return (
    <div
      className={cn(
        'relative w-fit max-w-full rounded-[24px] py-2.5 pl-2.5 pr-4',
        mine ? BUBBLE_OWN : BUBBLE_THEIRS,
        !mine && continuesRun && BUBBLE_CONTINUES_RUN,
      )}
    >
      {header && <div className="mb-[5px] pl-1">{header}</div>}
      <div className="flex items-center gap-2.5">
        <span className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-background">
          <Icon aria-hidden fill="currentColor" className={cn('size-[17px]', iconClassName)} />
        </span>
        <div className="min-w-0">
          <div className="text-[15px] font-medium leading-5 text-foreground">{title}</div>
          <div className="text-[12.5px] leading-4 text-muted-foreground" title={fullTime}>
            {detail}
          </div>
        </div>
      </div>
      {action && <div className="mt-[5px] pl-1">{action}</div>}
    </div>
  );
}

function CallNoticeRow({
  message,
  call,
  compact,
  groupEnd,
  showsAuthor,
  isLive,
  liveCallId,
}: Readonly<{
  message: MessageItemMessage;
  call: CallSummary;
  compact?: boolean;
  groupEnd?: boolean;
  showsAuthor?: boolean;
  isLive: boolean;
  /** The live call's id, for Join call. */
  liveCallId?: string;
}>) {
  const { t, format } = useI18n();
  const { userId } = useAuth();
  const callContext = useWeldChatCallOptional();
  const tc = t.weldchat.callHistory;
  const isMine = !!userId && call.initiatorId === userId;
  const state = callRowState(call, isLive, isMine);
  const video = call.callType === 'video';
  const seconds = state === 'answered' ? callSeconds(call) : undefined;
  const createdAt = message.createdAt ?? undefined;
  const detail = [
    callRowStatus(tc, state),
    shortTime(createdAt),
    seconds === undefined ? null : lastedText(tc, format, seconds),
  ]
    .filter(Boolean)
    .join(' · ');
  const canJoin = state === 'live' && !!liveCallId && !!callContext && callContext.callId !== liveCallId;
  const notice = useNoticeAuthor({
    message,
    authorId: call.initiatorId ?? message.authorId,
    authorName: call.initiatorName || message.authorName || t.weldchat.callRoom.participant,
    mine: isMine,
    showsAuthor,
    compact,
  });

  return (
    <NoticeRow
      message={message}
      notice={notice}
      compact={compact}
      groupEnd={groupEnd}
      data-testid="chat-call-notice"
      data-call-state={state}
    >
      <CallBubble
        mine={isMine}
        continuesRun={compact}
        header={notice.header}
        icon={callRowIcon(state, video)}
        iconClassName={CALL_ICON_COLOR[state]}
        title={callRowTitle(tc, state, video)}
        detail={detail}
        fullTime={formatFullTime(createdAt)}
        action={
          canJoin && (
            <Button
              type="button"
              variant="link"
              onClick={() => callContext.joinCall(liveCallId)}
              className="h-auto p-0 text-sm font-medium"
            >
              {tc.joinCall}
            </Button>
          )
        }
      />
    </NoticeRow>
  );
}

/** Scroll to a message in the list and flash it (a pin notice's link to what was pinned). */
function jumpToMessage(messageId: string) {
  const el = document.querySelector(`[data-message-id="${messageId}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('pinned-highlight');
  setTimeout(() => el.classList.remove('pinned-highlight'), 1000);
}

/** "Pinned a message." under the name of who pinned it; the line jumps to that message. */
function PinNoticeRow({
  message,
  pinnedMessageId,
  compact,
  groupEnd,
  showsAuthor,
}: Readonly<{
  message: MessageItemMessage;
  pinnedMessageId?: string;
  compact?: boolean;
  groupEnd?: boolean;
  showsAuthor?: boolean;
}>) {
  const { t } = useI18n();
  const { userId } = useAuth();
  const label = t.weldchat.messageItem.pinnedMessage;
  const mine = isOwnMessage(message, userId);
  const notice = useNoticeAuthor({
    message,
    authorId: message.authorId,
    authorName: message.authorName || t.weldchat.callRoom.participant,
    mine,
    showsAuthor,
    compact,
  });
  return (
    <NoticeRow message={message} notice={notice} compact={compact} groupEnd={groupEnd} data-testid="chat-pin-notice">
      <MessageBubble
        mine={mine}
        continuesRun={compact}
        header={notice.header}
        time={shortTime(message.createdAt ?? undefined)}
        fullTime={formatFullTime(message.createdAt ?? undefined)}
        content={message.content}
      >
        <Pin aria-hidden className="mr-1.5 inline-block size-4 align-[-3px] text-muted-foreground" />
        {pinnedMessageId ? (
          <button type="button" onClick={() => jumpToMessage(pinnedMessageId)} className="text-left hover:underline">
            {label}
          </button>
        ) : (
          <span>{label}</span>
        )}
      </MessageBubble>
    </NoticeRow>
  );
}

function SystemMessage({
  message,
  systemMatch,
}: Readonly<{
  message: MessageItemMessage;
  systemMatch: RegExpMatchArray | null;
}>) {
  const linkedMessageId = systemMatch?.[1];
  const labelText = systemMatch
    ? `${message.authorName} ${systemMatch[2]}`
    : message.content;

  const handleSystemClick = () => {
    if (linkedMessageId) jumpToMessage(linkedMessageId);
  };

  const SystemIcon = systemIcon(labelText?.toLowerCase() || '');

  const chipClassName = cn(
    'inline-flex items-center gap-1.5 text-xs rounded-md px-3 py-1 text-muted-foreground bg-muted/70 dark:bg-muted/50',
    linkedMessageId && 'cursor-pointer hover:bg-muted',
  );
  const time = shortTime(message.createdAt ?? undefined);
  const chipContent = (
    <>
      {SystemIcon && <SystemIcon className="h-3 w-3 flex-shrink-0" />}
      {labelText}
      {time && (
        <>
          <span aria-hidden className="text-muted-foreground/50">·</span>
          <time dateTime={message.createdAt ?? undefined} title={formatFullTime(message.createdAt ?? undefined)} className="tabular-nums">{time}</time>
        </>
      )}
    </>
  );

  return (
    <div data-message-id={message.id} className="flex justify-center py-1.5 px-2 md:px-4">
      {linkedMessageId ? (
        <button type="button" onClick={handleSystemClick} className={chipClassName}>
          {chipContent}
        </button>
      ) : (
        <span className={chipClassName}>{chipContent}</span>
      )}
    </div>
  );
}

function MessageAvatar({
  message,
  onAuthorClick,
}: Readonly<{
  message: MessageItemMessage;
  onAuthorClick: () => void;
}>) {
  const { t } = useI18n();

  if (message.authorType === 'agent') {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onAuthorClick}
        className={cn(AVATAR_CLASS, 'p-0 flex-shrink-0 bg-muted flex items-center justify-center text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring hover:opacity-80 transition-opacity')}
        title={`${message.authorName} ${t.weldchat.messageItem.agentClickDetails}`}
      >
        {message.authorAvatar || <Bot className="size-[13px] text-muted-foreground" />}
      </Button>
    );
  }

  // A WeldConnect workflow step (post_chat_message) — never clickable (there is
  // no teammate/agent profile behind it), just a workflow icon + its name.
  if (message.authorType === 'system') {
    return (
      <div
        className={cn(AVATAR_CLASS, 'flex-shrink-0 bg-muted flex items-center justify-center')}
        title={`${message.authorName} ${t.weldchat.messageItem.workflowClickDetails}`}
      >
        <Workflow className="size-[13px] text-muted-foreground" />
      </div>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={onAuthorClick}
      data-author-avatar
      className={cn(AVATAR_CLASS, 'p-0 flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring hover:opacity-80 transition-opacity')}
      title={t.weldchat.messageItem.viewProfile.replace('{name}', message.authorName ?? '')}
    >
      <MemberAvatar
        userId={message.authorId}
        name={message.authorName}
        picture={message.authorAvatar}
        className={AVATAR_CLASS}
        fallbackClassName="text-[12px] font-medium"
      />
    </Button>
  );
}

/** The author's line in the first bubble of someone else's run: the name (a button to their profile), badges, edited, the channel. */
function AuthorLine({
  message,
  showChannel,
  onAuthorClick,
}: Readonly<{ message: MessageItemMessage; showChannel?: boolean; onAuthorClick: () => void }>) {
  const { t, format } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-x-2">
      {message.authorType === 'system' ? (
        <span className="font-semibold text-sm">{message.authorName}</span>
      ) : (
        <Button type="button" variant="ghost" onClick={onAuthorClick} className={AUTHOR_NAME_CLASS}>
          {message.authorName}
        </Button>
      )}
      {message.authorType === 'agent' && (
        <Badge variant="secondary" className="text-[10px] h-4 px-1 font-normal">{t.weldchat.memberList.agentBadge}</Badge>
      )}
      {message.authorType === 'system' && (
        <Badge variant="secondary" className="text-[10px] h-4 px-1 font-normal">{t.weldchat.messageItem.workflowBadge}</Badge>
      )}
      {message.isEdited && <span className="text-xs text-muted-foreground">{t.weldchat.messageItem.edited}</span>}
      {showChannel && message.channelName && (
        <span className="text-xs text-muted-foreground">
          {format(t.weldchat.messageItem.inChannel, { name: message.channelName })}
        </span>
      )}
    </div>
  );
}

/** What goes under a bubble without an author's line: "edited", and the channel in a list across channels. */
function messageCaptions(
  message: MessageItemMessage,
  showChannel: boolean | undefined,
  t: ReturnType<typeof useI18n>['t'],
  format: ReturnType<typeof useI18n>['format'],
): string[] {
  return [
    message.isEdited ? t.weldchat.messageItem.edited : null,
    showChannel && message.channelName ? format(t.weldchat.messageItem.inChannel, { name: message.channelName }) : null,
  ].filter((caption): caption is string => !!caption);
}

/** Agent placeholder content still in flight: anything an agent ends in "…". */
const AGENT_THINKING_END = /…\s*$/;

/**
 * A message's text in its bubble. An agent's reply still in flight shows a
 * pulse and three bouncing dots, so it reads as working.
 */
function MessageTextBubble({
  message,
  mine,
  continuesRun,
  header,
  thinkingLabel,
  children,
}: Readonly<{
  message: MessageItemMessage;
  mine: boolean;
  continuesRun?: boolean;
  header: ReactNode;
  thinkingLabel: string;
  children: ReactNode;
}>) {
  const isAgentThinking = message.authorType === 'agent' && AGENT_THINKING_END.test(String(message.content));
  return (
    <MessageBubble
      mine={mine}
      continuesRun={continuesRun}
      header={header}
      time={shortTime(message.createdAt ?? undefined)}
      fullTime={formatFullTime(message.createdAt ?? undefined)}
      content={message.content}
      testId={isAgentThinking ? undefined : 'chat-message-content'}
    >
      {isAgentThinking ? (
        <AgentThinking text={String(message.content).replace(AGENT_THINKING_END, '').trim()} label={thinkingLabel} />
      ) : (
        children
      )}
    </MessageBubble>
  );
}

function AgentThinking({ text, label }: Readonly<{ text: string; label: string }>) {
  return (
    <span className="inline-flex items-center gap-2 text-muted-foreground animate-pulse">
      {text && <span>{text}</span>}
      <span className="inline-flex gap-0.5" aria-label={label}>
        <span className="h-1 w-1 rounded-full bg-current [animation:weldchat-bounce_1s_ease-in-out_infinite]" />
        <span className="h-1 w-1 rounded-full bg-current [animation:weldchat-bounce_1s_ease-in-out_0.15s_infinite]" />
        <span className="h-1 w-1 rounded-full bg-current [animation:weldchat-bounce_1s_ease-in-out_0.3s_infinite]" />
      </span>
    </span>
  );
}

/** The 16px avatar of the author a reply answers; an agent's is its emoji icon, not an image. */
function ReplyAuthorAvatar({ author }: Readonly<{ author: NonNullable<MessageItemProps['replyToMessage']> }>) {
  if (author.authorAvatar && !isImageUrl(author.authorAvatar)) {
    return (
      <Avatar className="h-4 w-4">
        <AvatarFallback className="text-[8px]">{author.authorAvatar}</AvatarFallback>
      </Avatar>
    );
  }
  return (
    <MemberAvatar
      userId={author.authorId}
      name={author.authorName}
      picture={author.authorAvatar}
      className="h-4 w-4"
      fallbackClassName="text-[8px]"
    />
  );
}

/**
 * Everything under a message's text: what an agent showed or asks to
 * approve, cards, a forwarded message, the files the text doesn't place
 * inline, captions, reactions and the thread link.
 */
function MessageExtras({
  message,
  channelId,
  membersMap,
  gallery,
  layout,
  captions,
  onOpenThread,
}: Readonly<{
  message: MessageItemMessage;
  channelId: string;
  membersMap: MessageItemProps['membersMap'];
  gallery: readonly MessageFile[];
  layout: RowLayout;
  captions: readonly string[];
  /** Opens the thread beside the channel; without it the link goes to the thread's page (a list across channels). */
  onOpenThread?: () => void;
}>) {
  const { t } = useI18n();
  const hasReactions = !!message.reactions && Object.keys(message.reactions).length > 0;
  const replyCount = message.threadReplyCount ?? 0;
  return (
    <>
      {/* Charts, figures, tables and record cards the agent showed */}
      <MessageVisuals message={message} />

      {/* A poll's options, under its question */}
      <MessagePoll message={message} channelId={channelId} membersMap={membersMap} />

      {/* Actions the agent is waiting on a person to approve */}
      <MessageApprovals message={message} />

      {/* A WeldMerge update (or an item shared with /merge) as a card */}
      <MessageWeldMergeCard message={message} />

      {/* A question to the accountant on a WeldBooks record: its status and the actions on it */}
      <MessageQuestionBar message={message} channelId={channelId} membersMap={membersMap} />

      {/* Forwarded message snapshot */}
      {message.forwardedFrom && (
        <ForwardedMessage
          forwardedFrom={message.forwardedFrom}
          channelId={channelId}
          parentMessageId={message.id}
          membersMap={membersMap}
        />
      )}

      {/* Attachments the text doesn't place inline */}
      {gallery.length > 0 && (
        <div className={cn('flex flex-wrap gap-2', layout === 'mine' && 'justify-end')}>
          {gallery.map((att) => (
            <FilePreview key={att.id} attachment={att as unknown as PreviewAttachment} channelId={channelId} messageId={message.id} />
          ))}
        </div>
      )}

      {captions.length > 0 && <span className="text-xs text-muted-foreground">{captions.join(' · ')}</span>}

      {/* Reactions, over the bottom edge of the bubble (or the last file) */}
      {hasReactions && message.reactions && (
        <ReactionBar
          reactions={message.reactions}
          messageId={message.id}
          channelId={channelId}
          align={layout === 'mine' ? 'end' : 'start'}
          overlap={captions.length === 0 && (!!message.content || gallery.length > 0)}
        />
      )}

      {replyCount > 0 && (
        <ThreadIndicator
          channelId={channelId}
          messageId={message.id}
          onOpen={onOpenThread}
          lastReplyAt={message.threadLastReplyAt ?? message.lastReplyAt}
        >
          {plural(replyCount, t.weldchat.messageItem.replyCountForms, getLocale())}
        </ThreadIndicator>
      )}
    </>
  );
}

/** A system notice: a call, a pin (both drawn as a message from who did it), or a centred chip. */
function SystemNoticeItem({
  message,
  call,
  compact,
  groupEnd,
  showsAuthor,
  hasActiveCall,
  activeCallId,
}: Readonly<
  Pick<MessageItemProps, 'message' | 'call' | 'compact' | 'groupEnd' | 'showsAuthor' | 'hasActiveCall' | 'activeCallId'>
>) {
  if (call) {
    return (
      <CallNoticeRow
        message={message}
        call={call}
        compact={compact}
        groupEnd={groupEnd}
        showsAuthor={showsAuthor}
        isLive={!!hasActiveCall}
        liveCallId={activeCallId}
      />
    );
  }
  const systemMatch = matchSystemNotice(message);
  if (isPinNotice(message)) {
    return (
      <PinNoticeRow
        message={message}
        pinnedMessageId={systemMatch?.[1]}
        compact={compact}
        groupEnd={groupEnd}
        showsAuthor={showsAuthor}
      />
    );
  }
  return <SystemMessage message={message} systemMatch={systemMatch} />;
}

export function MessageItem({
  message,
  compact,
  groupEnd,
  showsAuthor = true,
  showChannel,
  channelId,
  membersMap,
  replyToMessage,
  readBy,
  hasActiveCall,
  activeCallId,
  call,
  record,
}: Readonly<MessageItemProps>) {
  const [isHovered, setIsHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const { userId } = useAuth();
  const { t, format } = useI18n();
  const { openUserProfile, openAgentProfile, openThread } = useChatContext();
  const place = commentPlace(message, record, () => t.weldboard.editor.comments.onBoard);
  const resolvedChannelId = channelId || message.channelId || '';
  // The cache-side `ChatAttachment` models only the fields cache-merge helpers
  // touch (all optional); real rows always carry the full upload shape.
  const messageFiles = (message.attachments as unknown as MessageFile[] | undefined) ?? NO_FILES;
  const { body: renderedContent, gallery } = useMessageBody(
    message.content,
    messageFiles,
    membersMap,
    resolvedChannelId,
    message.id,
  );
  const isMentioned = mentionsUser(message.content, userId);
  const handleAuthorClick = () => {
    if (!message.authorId) return;
    // A workflow-posted message (authorId "workflow:<id>") has no profile
    // behind it — nothing to open.
    if (message.authorType === 'system') return;
    // Agent replies open the agent profile panel; human replies open the
    // teammate profile panel (same UX, different data source).
    if (message.authorType === 'agent') {
      openAgentProfile(message.authorId);
    } else {
      openUserProfile(message.authorId);
    }
  };

  // The `[system…]` prefix is only honoured on real system messages (and the
  // legacy pin notice), so a member can't type a fake notice.
  if (isSystemNotice(message)) {
    return (
      <SystemNoticeItem
        message={message}
        call={call}
        compact={compact}
        groupEnd={groupEnd}
        showsAuthor={showsAuthor}
        hasActiveCall={hasActiveCall}
        activeCallId={activeCallId}
      />
    );
  }

  const mine = isOwnMessage(message, userId);
  const layout = rowLayout(mine, showsAuthor);
  // The author's line, inside the first bubble of someone else's run.
  const header =
    layout === 'theirs' && !compact ? (
      <AuthorLine message={message} showChannel={showChannel} onAuthorClick={handleAuthorClick} />
    ) : null;
  // Without an author's line, "edited" (and the channel, in a list across
  // channels) goes under the bubble.
  const captions = header ? [] : messageCaptions(message, showChannel, t, format);

  const bubble = message.content ? (
    <MessageTextBubble
      message={message}
      mine={mine}
      continuesRun={compact}
      header={header}
      thinkingLabel={t.weldchat.messageItem.agentThinking}
    >
      {renderedContent}
    </MessageTextBubble>
  ) : null;

  const extras = (
    <MessageExtras
      message={message}
      channelId={resolvedChannelId}
      membersMap={membersMap}
      gallery={gallery}
      layout={layout}
      captions={captions}
      onOpenThread={showChannel ? undefined : () => openThread(message.id)}
    />
  );

  return (
    <MessageContextMenu message={message} channelId={resolvedChannelId} readBy={readBy}>
    <div
      ref={rowRef}
      data-message-id={message.id}
      data-testid="chat-message"
      className={cn(
        // Always reserve the 2px left border so the mention highlight only
        // changes color, not layout — otherwise mentioned messages would
        // shift relative to surrounding messages and the text "jumps".
        'group group/message relative px-2 hover:bg-muted/50 transition-colors border-l-2 border-l-transparent',
        // Close within one author's run, a little more where the author changes.
        compact ? 'pt-[3px]' : 'pt-[10px]',
        isMentioned && 'bg-yellow-50/60 dark:bg-yellow-900/10 border-l-yellow-400 dark:border-l-yellow-500',
        message._optimistic && 'opacity-60',
      )}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => { if (!menuOpen) setIsHovered(false); }}
    >
      {/* Reply reference */}
      {replyToMessage && (
        <ReferenceLine
          layout={layout}
          lead={<ReplyAuthorAvatar author={replyToMessage} />}
        >
          <span className="font-semibold text-foreground/70">{replyToMessage.authorName}</span>
          <span className="truncate max-w-[300px]">{messagePreviewText(replyToMessage.content ?? '', membersMap)}</span>
        </ReferenceLine>
      )}
      {/* The comment thread this message starts, on a sheet, a document or a
          board: drawn like a reply. */}
      {place && (
        <ReferenceLine testId="chat-message-comment-place" layout={layout}>
          <CommentPlaceText template={t.weldchat.messageItem.commentOn} place={place} href={recordHref(record)} />
        </ReferenceLine>
      )}
      <MessageRowFrame
        layout={layout}
        avatar={(groupEnd ?? true) ? <MessageAvatar message={message} onAuthorClick={handleAuthorClick} /> : null}
        first={bubble ?? <div className={cn('flex min-w-0 flex-col *:mt-1 *:first:mt-0', layout === 'mine' && 'items-end')}>{extras}</div>}
        rest={bubble ? extras : undefined}
      />

      {/* Hover actions */}
      {(isHovered || menuOpen) && (
        <MessageActions
          message={message}
          channelId={resolvedChannelId}
          readBy={readBy}
          side={layout === 'mine' ? 'left' : 'right'}
          onOpenChange={(open) => {
            setMenuOpen(open);
            // A menu closed: keep the bar while the pointer is still on the
            // message (the emoji button clicked again to close its menu), hide
            // it when the pointer is elsewhere (a reaction picked in the
            // menu, which hangs outside the row).
            if (!open) setIsHovered(rowRef.current?.matches(':hover') ?? false);
          }}
        />
      )}
    </div>
    </MessageContextMenu>
  );
}
