import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isSameDay } from 'date-fns';
import { ArrowDown, Lock, Paperclip } from 'lucide-react';
import { getTranslations } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type {
  DeskAttributeChange,
  DeskConversation,
  DeskMessage,
  DeskMessageAttachment,
  DeskPriority,
  DeskSlaMetric,
} from '@/hooks/queries/use-desk-queries';
import type { DeskWorkspaceMember } from '@/hooks/queries/use-desk-workspace-members';
import { MessageAvatar } from './message-avatar';
import { formatFileSize } from './attachments';
import { MessageTranslation } from './translation/message-translation';
import { LinkifiedText } from './linkified-text';
import { impactUrgencySentences, isLinkEvent, linkEventSentence } from './linked-timeline';
import { isServiceRequestEvent, serviceRequestEventSentence } from './service-request-timeline';
import { isProblemEvent, problemEventSentence } from './problem-timeline';
import { escalationSentence } from './escalation-label';
import { isPhoneTimelineMessage, PhoneTimelineRow } from './phone-timeline';
import { EmailMessageCard, messageDateLabel } from './email-message-card';
import { formatLocalized } from '@/lib/i18n/date-locale';

interface MessagesTimelineProps {
  conversation: DeskConversation;
  messages: DeskMessage[];
  members: DeskWorkspaceMember[];
  /** Names of visitors currently typing. */
  typing: string[];
  /** The customer has the widget open: a green dot on their avatar beside their latest message. */
  visitorOnline?: boolean;
  onRetry: (message: DeskMessage) => void;
  onDiscard: (message: DeskMessage) => void;
  /** Shown after the last message, inside the scrolling thread (email's reply bar). */
  footer?: ReactNode;
}

/** How close to the bottom still counts as "following the conversation". */
const STICK_THRESHOLD_PX = 120;

/** Images as thumbnails, other files as links with their size. */
function AttachmentList({
  attachments,
  spaced,
}: Readonly<{ attachments: DeskMessageAttachment[] | null; spaced: boolean }>) {
  if (!attachments?.length) return null;
  return (
    <div className={cn('flex flex-col gap-1', spaced && 'mt-2')}>
      {attachments.map((attachment) =>
        attachment.contentType.startsWith('image/') ? (
          <a key={attachment.url} href={attachment.url} target="_blank" rel="noreferrer" title={attachment.name}>
            <img
              src={attachment.url}
              alt={attachment.name}
              loading="lazy"
              className="max-h-48 max-w-full rounded-lg object-cover"
            />
          </a>
        ) : (
          <a
            key={attachment.url}
            href={attachment.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs underline underline-offset-2"
          >
            <Paperclip className="h-3 w-3 flex-shrink-0" />
            <span className="truncate">{attachment.name}</span>
            <span className="opacity-70 no-underline">· {formatFileSize(attachment.filesize)}</span>
          </a>
        ),
      )}
    </div>
  );
}

function memberLabel(members: DeskWorkspaceMember[], userId: string | null | undefined): string | null {
  if (!userId) return null;
  return members.find((m) => m.userId === userId)?.name ?? null;
}

/** The teammate someone or something was handed to, by name: also one who has left the workspace, never their id. */
function targetLabel(members: DeskWorkspaceMember[], userId: string | null | undefined): string {
  const name = memberLabel(members, userId);
  if (name) return name;
  // With nobody named, or without the member list yet, there is no former member to speak of.
  return userId && members.length > 0 ? getTranslations('deskCatalog').settings.list.unknownMember : getTranslations('deskInbox2').timeline.unknownActor;
}

function displayValue(value: unknown, t: ReturnType<typeof getTranslations<'deskInbox2'>>): string {
  if (Array.isArray(value)) return value.join(', ');
  if (value === true) return t.ticket.yes;
  if (value === false) return t.ticket.no;
  return String(value);
}

type Fill = (template: string, value?: unknown, field?: string) => string;

function isEmptyChange(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

/** "added x, y" and "removed z" lines for a tag list change. */
function tagSentences(change: DeskAttributeChange, fill: Fill, t: ReturnType<typeof getTranslations<'deskInbox2'>>): string[] {
  const before = Array.isArray(change.from) ? (change.from as string[]) : [];
  const after = Array.isArray(change.to) ? (change.to as string[]) : [];
  const added = after.filter((tag) => !before.includes(tag));
  const removed = before.filter((tag) => !after.includes(tag));
  const lines: string[] = [];
  if (added.length) lines.push(fill(t.timeline.tagsAdded, added));
  if (removed.length) lines.push(fill(t.timeline.tagsRemoved, removed));
  return lines;
}

function changeSentences(change: DeskAttributeChange, fill: Fill, t: ReturnType<typeof getTranslations<'deskInbox2'>>): string[] {
  const cleared = isEmptyChange(change.to);
  switch (change.field) {
    case 'ticketType':
      return [cleared ? fill(t.timeline.typeCleared) : fill(t.timeline.typeSet, change.to)];
    case 'team':
      return [cleared ? fill(t.timeline.teamCleared) : fill(t.timeline.teamSet, change.to)];
    case 'priority': {
      const priority = change.to as DeskPriority | null;
      return [priority ? fill(t.timeline.prioritySet, t.ticket.priorities[priority] ?? priority) : fill(t.timeline.priorityCleared)];
    }
    case 'tags':
      return tagSentences(change, fill, t);
    case 'impact':
    case 'urgency':
      return impactUrgencySentences(change, fill);
    case 'customField': {
      const field = change.label ?? change.key;
      return [cleared ? fill(t.timeline.fieldCleared, undefined, field) : fill(t.timeline.fieldSet, change.to, field)];
    }
    default:
      return [];
  }
}

/** One line per ticket field an `attributes_changed` event changed. */
function attributeSentences(message: DeskMessage, actor: string): string[] {
  const t = getTranslations('deskInbox2');
  const fill: Fill = (template, value, field) =>
    template
      .replace('{actor}', actor)
      .replace('{value}', value === undefined ? '' : displayValue(value, t))
      .replace('{field}', field ?? '');
  return (message.metadata?.changes ?? []).flatMap((change) => changeSentences(change, fill, t));
}

function eventSentence(message: DeskMessage, members: DeskWorkspaceMember[], visitorLabel: string) {
  const t = getTranslations('deskInbox2');
  const eventType = message.metadata?.eventType;
  if (eventType === 'rated') {
    const rating = t.timeline.ratingLabel.replace('{rating}', String(message.metadata?.rating ?? '?'));
    return t.timeline.ratingChanged.replace('{actor}', visitorLabel).replace('{rating}', rating);
  }
  const actor = memberLabel(members, message.authorId) ?? t.timeline.unknownActor;
  if (eventType === 'closed') return t.timeline.closed.replace('{actor}', actor);
  if (eventType === 'reopened') return t.timeline.opened.replace('{actor}', actor);
  if (eventType === 'unassigned') return t.timeline.assignmentUnassigned.replace('{actor}', actor);
  if (eventType === 'escalated') return escalationSentence(message.metadata, (id) => targetLabel(members, id));
  if (eventType === 'sla_warning' || eventType === 'sla_breached') {
    const metric = message.metadata?.metric as DeskSlaMetric | undefined;
    const label = (metric && t.sla.metrics[metric]) || 'SLA';
    return (eventType === 'sla_warning' ? t.timeline.slaWarning : t.timeline.slaBreached).replace('{metric}', label);
  }
  if (eventType === 'forwarded') {
    const list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
    const to = [...list(message.metadata?.to), ...list(message.metadata?.cc)].join(', ');
    return t.timeline.forwarded.replace('{actor}', actor).replace('{to}', to);
  }
  if (eventType === 'assigned') {
    const target = targetLabel(members, message.metadata?.assigneeId);
    if (message.metadata?.auto) return t.timeline.autoAssigned.replace('{target}', target);
    return t.timeline.assignmentToAdmin.replace('{actor}', actor).replace('{target}', target);
  }
  const linked =
    linkEventSentence(message, actor) ??
    problemEventSentence(message, actor) ??
    serviceRequestEventSentence(message, actor, (id) => targetLabel(members, id));
  if (linked) return linked;
  return message.body || t.timeline.genericEvent.replace('{actor}', actor).replace('{event}', eventType ?? 'event');
}

/** Who wrote a message: the customer, the AI, or the teammate by name. */
function authorLabel(message: DeskMessage, members: DeskWorkspaceMember[], visitorLabel: string): string {
  if (message.authorType === 'visitor') return visitorLabel;
  if (message.authorType === 'bot') return getTranslations('deskInbox2').pane.ai;
  const member = members.find((m) => m.userId === message.authorId);
  return member?.name ?? memberLabel(members, message.authorId) ?? 'Agent';
}

/** A state change on the timeline; a rating also shows the visitor's comment under it. */
function EventRow({
  message,
  members,
  visitorLabel,
  withDay,
}: Readonly<{
  message: DeskMessage;
  members: DeskWorkspaceMember[];
  visitorLabel: string;
  /** No day line above it (an email thread): the time says which day. */
  withDay: boolean;
}>) {
  const createdAt = new Date(message.createdAt);
  const time = withDay ? messageDateLabel(createdAt) : formatLocalized(createdAt, 'p');
  const comment = message.metadata?.eventType === 'rated' ? message.metadata.ratingComment : null;
  if (message.metadata?.eventType === 'attributes_changed') {
    const actor = memberLabel(members, message.authorId) ?? getTranslations('deskInbox2').timeline.unknownActor;
    return (
      <div className="py-2 px-4" data-testid="desk-inbox-attributes-event">
        {attributeSentences(message, actor).map((sentence, index) => (
          // A sentence can repeat (two fields cleared), so the index keeps keys unique.
          <p key={`${index}-${sentence}`} className="text-xs text-muted-foreground text-center flex items-center justify-center gap-1">
            <Lock className="h-3 w-3 flex-shrink-0" />
            {sentence} · {time}
          </p>
        ))}
      </div>
    );
  }
  if (isLinkEvent(message) || isProblemEvent(message) || isServiceRequestEvent(message)) {
    // Internal: links, merges, major incidents and problems stay with the team.
    return (
      <p className="text-xs text-muted-foreground text-center py-2 px-4 flex items-center justify-center gap-1" data-testid="desk-inbox-link-event">
        <Lock className="h-3 w-3 flex-shrink-0" />
        {eventSentence(message, members, visitorLabel)} · {time}
      </p>
    );
  }
  if (message.metadata?.eventType === 'forwarded') {
    // Internal: who an email went on to, and the note the agent sent with it.
    return (
      <div className="py-2 px-4" data-testid="desk-inbox-forward-event">
        <p className="text-xs text-muted-foreground text-center flex items-center justify-center gap-1">
          <Lock className="h-3 w-3 flex-shrink-0" />
          {eventSentence(message, members, visitorLabel)} · {time}
        </p>
        {message.body && (
          <p className="mx-auto mt-1 max-w-md text-center text-xs italic text-foreground/80 whitespace-pre-wrap break-words">
            “{message.body}”
          </p>
        )}
      </div>
    );
  }
  const slaEvent = message.metadata?.eventType;
  if (slaEvent === 'sla_warning' || slaEvent === 'sla_breached') {
    // Internal, like a note: only the team sees SLA warnings and breaches.
    return (
      <p
        className={cn(
          'text-xs text-center py-2 px-4 flex items-center justify-center gap-1',
          slaEvent === 'sla_breached' ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400',
        )}
        data-testid="desk-inbox-sla-event"
      >
        <Lock className="h-3 w-3 flex-shrink-0" />
        {eventSentence(message, members, visitorLabel)} · {time}
      </p>
    );
  }
  return (
    <>
      <p className="text-xs text-muted-foreground text-center py-2 px-4">
        {eventSentence(message, members, visitorLabel)} · {time}
      </p>
      {comment && (
        <p
          className="mx-auto -mt-1 mb-2 max-w-md px-4 text-center text-xs italic text-foreground/80 whitespace-pre-wrap break-words"
          data-testid="desk-inbox-rating-comment"
        >
          “{comment}”
        </p>
      )}
    </>
  );
}

type Strings = ReturnType<typeof getTranslations<'deskInbox2'>>;

/** How long ago, short: "Now", "4min", "2h", "3d", then the date. */
function shortAgo(date: Date, now: number, t: Strings): string {
  const minutes = Math.floor((now - date.getTime()) / 60_000);
  if (minutes < 1) return t.pane.timeNow;
  if (minutes < 60) return t.pane.timeMinutes.replace('{n}', String(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t.pane.timeHours.replace('{n}', String(hours));
  const days = Math.floor(hours / 24);
  if (days < 7) return t.pane.timeDays.replace('{n}', String(days));
  return formatLocalized(date, 'MMM d');
}

function DaySeparator({ date }: Readonly<{ date: Date }>) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <div className="h-px flex-1 bg-border/70" />
      <span className="text-xs font-medium text-muted-foreground">{formatLocalized(date, 'PPP')}</span>
      <div className="h-px flex-1 bg-border/70" />
    </div>
  );
}

function TypingBubble({ names }: Readonly<{ names: string[] }>) {
  const t = getTranslations('deskInbox2');
  return (
    <div className="flex items-end gap-2 px-4 pt-1 pb-2" data-testid="desk-inbox-typing">
      <div className="w-6 flex-shrink-0" />
      {/* The dots alone; "… is typing" is there for screen readers only. */}
      <div className="inline-flex items-center gap-1 rounded-xl rounded-bl-[4px] bg-muted px-3.5 py-3">
        <span className="sr-only">{t.pane.visitorTyping.replace('{name}', names[0])}</span>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            aria-hidden
            className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60 motion-safe:animate-bounce"
            style={{ animationDelay: `${i * 150}ms` }}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Which messages of an email conversation start open: the latest email and
 * anything after it (a note, a reply still sending), and every message that
 * failed to send. The rest start as one-line rows, as WeldMail's thread does.
 */
function emailOpenByDefault(messages: DeskMessage[]): (message: DeskMessage, index: number) => boolean {
  const latestEmail = messages.findLastIndex((m) => m.kind === 'message' && !isPhoneTimelineMessage(m));
  return (message, index) => index >= latestEmail || message.pending === 'failed';
}

/** One chat message: a bubble, its avatar beside it and the time inside it (Intercom's inbox). */
function ChatMessageRow({
  conversation,
  messages,
  message,
  label,
  memberPicture,
  online,
  showDay,
  now,
  onRetry,
  onDiscard,
}: Readonly<{
  conversation: DeskConversation;
  messages: DeskMessage[];
  message: DeskMessage;
  label: string;
  memberPicture?: string | null;
  /** The customer's latest message while they are online. */
  online: boolean;
  showDay: boolean;
  now: number;
  onRetry: (message: DeskMessage) => void;
  onDiscard: (message: DeskMessage) => void;
}>) {
  const t = getTranslations('deskInbox2');
  const created = new Date(message.createdAt);
  const isVisitor = message.authorType === 'visitor';
  const isNote = message.kind === 'note';
  const isBot = message.authorType === 'bot';
  return (
    <div>
      {showDay && <DaySeparator date={created} />}
      <div className={cn('flex items-end gap-2 px-4 pt-3', isVisitor ? 'flex-row' : 'flex-row-reverse')}>
        <MessageAvatar
          label={label}
          authorId={message.authorId}
          memberPicture={memberPicture}
          isVisitor={isVisitor}
          isBot={isBot}
          onlineLabel={online ? t.pane.online : undefined}
        />
        <div className={cn('flex flex-col max-w-[70%] min-w-0', isVisitor ? 'items-start' : 'items-end')}>
          <div
            className={cn(
              // The corner beside the avatar (bottom left for the customer, bottom right for the team) is sharp.
              'rounded-xl px-3.5 pt-2.5 pb-2 text-[14px] leading-relaxed',
              isVisitor ? 'rounded-bl-[4px]' : 'rounded-br-[4px]',
              isVisitor && 'bg-muted text-foreground',
              !isVisitor && !isNote && 'bg-indigo-100 text-gray-900 dark:bg-indigo-500/20 dark:text-foreground',
              isNote &&
                'bg-amber-50 text-amber-950 border border-amber-200 dark:bg-amber-950/30 dark:text-amber-100 dark:border-amber-900',
              message.pending === 'sending' && 'opacity-70',
              message.pending === 'failed' && 'opacity-60 ring-1 ring-destructive/60',
            )}
          >
            <span className="sr-only">{label}: </span>
            {message.body && (
              <div className="whitespace-pre-wrap break-words">
                <LinkifiedText text={message.body} />
              </div>
            )}
            <AttachmentList attachments={message.attachments} spaced={Boolean(message.body)} />
            <div
              className={cn(
                'mt-1 flex items-center gap-1 text-[11px] leading-4',
                isVisitor && 'text-muted-foreground',
                !isVisitor && !isNote && 'justify-end text-gray-500 dark:text-muted-foreground',
                isNote && 'justify-end text-amber-700 dark:text-amber-400',
              )}
            >
              {isNote && (
                <>
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>{t.pane.internalNote}</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              {message.pending === 'sending' ? (
                <span>{t.pane.sending}</span>
              ) : (
                <time dateTime={message.createdAt} title={formatLocalized(created, 'PPpp')}>
                  {shortAgo(created, now, t)}
                </time>
              )}
            </div>
          </div>
          <MessageTranslation conversation={conversation} messages={messages} message={message} />
          {message.pending === 'failed' && (
            <span className="mt-1 text-[11px] text-destructive">
              {t.pane.notSent} ·{' '}
              <button type="button" className="underline underline-offset-2" onClick={() => onRetry(message)}>
                {t.pane.retry}
              </button>
              {' · '}
              <button type="button" className="underline underline-offset-2" onClick={() => onDiscard(message)}>
                {t.pane.discard}
              </button>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function MessagesTimeline({ conversation, messages, members, typing, visitorOnline = false, onRetry, onDiscard, footer }: Readonly<MessagesTimelineProps>) {
  const t = getTranslations('deskInbox2');
  // Email conversations read as WeldMail's thread: messages as rows that open and close, no bubbles or day lines.
  const isEmail = conversation.channel === 'email';
  const [emailToggled, setEmailToggled] = useState<Record<string, boolean>>({});
  const openByDefault = emailOpenByDefault(messages);
  // The last row drops its line, as WeldMail's newest message does; an event after it keeps the lines on.
  const newestEmailId = isEmail ? messages.at(-1)?.id : undefined;
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [showJump, setShowJump] = useState(false);
  // A clock so "4min" moves on while the conversation is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const visitorLabel = conversation.name || conversation.email || t.pane.visitor;
  // The customer's latest bubble carries the online dot.
  const latestVisitorId = visitorOnline
    ? messages.findLast((m) => m.authorType === 'visitor' && m.kind !== 'event' && !isPhoneTimelineMessage(m))?.id
    : undefined;

  const scrollToBottom = useCallback((behavior: ScrollBehavior) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    stickRef.current = true;
    setShowJump(false);
  }, []);

  // Opening a conversation lands on the latest message, instantly.
  useLayoutEffect(() => {
    stickRef.current = true;
    scrollToBottom('auto');
  }, [conversation.id, scrollToBottom]);

  // New content: follow along if the agent is at the bottom (or just sent
  // something); otherwise leave their scroll alone and offer a jump button.
  const last = messages.at(-1);
  const lastKey = `${messages.length}:${last?.id ?? ''}:${last?.pending ?? ''}:${typing.length}`;
  useEffect(() => {
    const ownSend = last?.pending === 'sending';
    if (stickRef.current || ownSend) scrollToBottom('smooth');
    else setShowJump(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastKey]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX;
    stickRef.current = atBottom;
    if (atBottom) setShowJump(false);
  };

  return (
    <div className="relative flex-1 min-h-0">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        // The email reply bar sticks to the bottom: padding there would show the thread under it.
        className={cn('h-full overflow-y-auto', !isEmail && 'py-2', isEmail && !footer && 'pb-2')}
        data-testid="desk-inbox-timeline"
        data-variant={isEmail ? 'email' : 'chat'}
      >
        {messages.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-16">{t.pane.partsEmpty}</p>
        )}
        {messages.map((message, index) => {
          const prev = messages[index - 1];
          const created = new Date(message.createdAt);
          // Email rows carry their own date, as in WeldMail: no day lines between them.
          const showDay = !isEmail && (!prev || !isSameDay(new Date(prev.createdAt), created));

          if (message.kind === 'event') {
            return (
              // In an email thread an event is a row of its own, with a line under it like the messages.
              <div key={message.clientId ?? message.id} className={cn(isEmail && 'border-b border-border')}>
                {showDay && <DaySeparator date={created} />}
                <EventRow message={message} members={members} visitorLabel={visitorLabel} withDay={isEmail} />
              </div>
            );
          }

          // Phone events and voicemail: a timeline line or a player, not a bubble from an agent.
          if (isPhoneTimelineMessage(message)) {
            return (
              <div key={message.clientId ?? message.id}>
                {showDay && <DaySeparator date={created} />}
                <PhoneTimelineRow message={message} />
              </div>
            );
          }

          const member = members.find((m) => m.userId === message.authorId);
          const label = authorLabel(message, members, visitorLabel);

          if (isEmail) {
            const key = message.clientId ?? message.id;
            const expanded = emailToggled[key] ?? openByDefault(message, index);
            return (
              <EmailMessageCard
                key={key}
                conversation={conversation}
                messages={messages}
                message={message}
                authorName={label}
                memberPicture={member?.picture}
                expanded={expanded}
                newest={message.id === newestEmailId}
                onToggle={() => setEmailToggled((current) => ({ ...current, [key]: !expanded }))}
                onRetry={onRetry}
                onDiscard={onDiscard}
              />
            );
          }

          return (
            <ChatMessageRow
              key={message.clientId ?? message.id}
              conversation={conversation}
              messages={messages}
              message={message}
              label={label}
              memberPicture={member?.picture}
              online={message.id === latestVisitorId}
              showDay={showDay}
              now={now}
              onRetry={onRetry}
              onDiscard={onDiscard}
            />
          );
        })}
        {!isEmail && typing.length > 0 && <TypingBubble names={typing} />}
        {footer ?? <div className="h-2" />}
      </div>
      {showJump && (
        <button
          type="button"
          onClick={() => scrollToBottom('smooth')}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium shadow-md hover:bg-muted"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          {t.pane.newMessages}
        </button>
      )}
    </div>
  );
}
