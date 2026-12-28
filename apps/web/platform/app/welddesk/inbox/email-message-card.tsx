import { useState, type ReactNode } from 'react';
import { isThisYear, isToday } from 'date-fns';
import { ChevronDown, Lock } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { getTranslations } from '@/lib/i18n';
import { formatLocalized } from '@/lib/i18n/date-locale';
import { cn } from '@/lib/utils';
import type { DeskConversation, DeskMessage } from '@/hooks/queries/use-desk-queries';
import { AttachmentChip } from '@/app/weldmail/components/attachment-chip';
import { MessageAvatar } from './message-avatar';
import { LinkifiedText } from './linkified-text';
import { MessageTranslation } from './translation/message-translation';

/**
 * One message of an email conversation, drawn as WeldMail draws a thread
 * (Gmail's layout): collapsed, a row with the avatar, the sender in a fixed
 * column, as much of the text as fits and the date; open, the sender over who
 * it went to (with the details behind the arrow), and the body under it.
 * Internal notes are rows of the same thread, tinted and marked.
 */

/** "jane.doe@example.com" → "Jane Doe", as WeldMail's "to" line names an address. */
function addressToName(email: string): string {
  return email
    .split('@')[0]
    .split('.')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : [];
}

/** Where an email came from and went to: the customer's from the stored headers, a reply's from the conversation. */
export function emailAddresses(message: DeskMessage, conversation: DeskConversation, authorName: string) {
  const meta = message.metadata ?? {};
  const customerEmail = conversation.email ?? undefined;
  if (message.authorType === 'visitor') {
    return {
      fromName: authorName,
      fromEmail: (typeof meta.emailFrom === 'string' && meta.emailFrom) || customerEmail,
      to: stringList(meta.emailTo),
      cc: stringList(meta.emailCc),
      subject: (typeof meta.emailSubject === 'string' && meta.emailSubject) || conversation.title || undefined,
    };
  }
  return {
    fromName: authorName,
    fromEmail: undefined,
    to: customerEmail ? [customerEmail] : [],
    cc: stringList(meta.emailCc),
    subject: conversation.title || undefined,
  };
}

/** When a message was sent: the time for today, otherwise the day (and the year when it isn't this one). */
export function messageDateLabel(date: Date): string {
  if (isToday(date)) return formatLocalized(date, 'p');
  return formatLocalized(date, isThisYear(date) ? 'MMM d, h:mm a' : 'MMM d, yyyy, h:mm a');
}

function MessageDate({ date }: Readonly<{ date: Date }>) {
  return (
    <time
      dateTime={date.toISOString()}
      className="mr-1 whitespace-nowrap text-[12px] text-muted-foreground"
      title={formatLocalized(date, 'PPpp')}
    >
      {messageDateLabel(date)}
    </time>
  );
}

/** The arrow after "to …": from, to, cc, date and subject, as WeldMail's details popover lists them. */
function EmailDetailsPopover({
  addresses,
  date,
}: Readonly<{ addresses: ReturnType<typeof emailAddresses>; date: Date }>) {
  const d = getTranslations('mail').messageDetail.details;
  const [open, setOpen] = useState(false);
  const person = (email: string, name?: string) =>
    name && name !== email ? (
      <span key={email} className="block break-all">
        <span className="font-medium">{name}</span> <span className="text-muted-foreground">&lt;{email}&gt;</span>
      </span>
    ) : (
      <span key={email} className="block break-all">
        {name ?? email}
      </span>
    );
  const row = (label: string, value: ReactNode) => (
    <>
      <dt className="text-right text-muted-foreground whitespace-nowrap">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={d.show}
          title={d.show}
          className="pointer-events-auto relative z-[1] -my-0.5 size-5 text-muted-foreground"
          data-testid="desk-email-details"
        >
          <ChevronDown className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(28rem,calc(100vw-2rem))] p-4" align="start">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px] leading-snug">
          {row(d.from, addresses.fromEmail ? person(addresses.fromEmail, addresses.fromName) : person(addresses.fromName))}
          {addresses.to.length > 0 && row(d.to, <div className="space-y-0.5">{addresses.to.map((email) => person(email))}</div>)}
          {addresses.cc.length > 0 && row(d.cc, <div className="space-y-0.5">{addresses.cc.map((email) => person(email))}</div>)}
          {row(d.date, formatLocalized(date, 'PPp'))}
          {addresses.subject && row(d.subject, addresses.subject)}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

/** The sender row's padding: a collapsed row is tight, the newest email sits a little lower than the rest. */
function headerPadding(expanded: boolean, newest: boolean): string {
  if (!expanded) return 'py-3';
  return newest ? 'pt-5 pb-2' : 'py-4';
}

function openAttachment(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function EmailMessageCard({
  conversation,
  messages,
  message,
  authorName,
  memberPicture,
  expanded,
  newest,
  onToggle,
  onRetry,
  onDiscard,
}: Readonly<{
  conversation: DeskConversation;
  messages: DeskMessage[];
  message: DeskMessage;
  authorName: string;
  memberPicture?: string | null;
  expanded: boolean;
  /** The conversation's latest message: open at the bottom without a line under it, as WeldMail's newest. */
  newest: boolean;
  onToggle: () => void;
  onRetry: (message: DeskMessage) => void;
  onDiscard: (message: DeskMessage) => void;
}>) {
  const t = getTranslations('deskInbox2');
  const tm = getTranslations('mail').messageDetail;
  const isNote = message.kind === 'note';
  const isVisitor = message.authorType === 'visitor';
  const created = new Date(message.createdAt);
  const addresses = emailAddresses(message, conversation, authorName);
  // Each address once: the support address can be in both To and Cc.
  const recipients = [...new Set([...addresses.to, ...addresses.cc].map((email) => email.toLowerCase()))].map(addressToName);
  // Without addresses on the message it went to the one side it can have gone to: us, or the customer.
  const otherSide = isVisitor ? tm.me : conversation.name;
  const toNames = recipients.length ? recipients.join(', ') : otherSide;
  const toLine = toNames ? `${tm.toWord} ${toNames}` : '';
  const attachments = message.attachments ?? [];
  const preview =
    message.body?.replace(/\s+/g, ' ').trim() || attachments.map((attachment) => attachment.name).join(', ');

  return (
    <div
      className={cn(
        !newest && 'border-b border-border',
        isNote && 'bg-amber-50/70 dark:bg-amber-950/20',
        message.pending === 'sending' && 'opacity-70',
      )}
      data-thread-message={message.id}
      data-testid="desk-email-message"
      data-expanded={expanded}
    >
      <div className={cn('relative flex items-center gap-3 px-3 md:px-4', headerPadding(expanded, newest))}>
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={authorName}
          onClick={onToggle}
          className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
        <MessageAvatar
          variant="mail"
          label={authorName}
          authorId={message.authorId}
          memberPicture={memberPicture}
          isVisitor={isVisitor}
          isBot={message.authorType === 'bot'}
        />
        {/* Collapsed, a message is one line: the name in a fixed column, so the texts line up, then as much as fits. */}
        <div className={cn('min-w-0 flex-1 pointer-events-none', !expanded && 'flex items-center gap-3')}>
          <div className={cn('flex min-w-0', !expanded && 'w-[120px]')}>
            <span className="truncate text-[14px] leading-[18px] font-semibold text-foreground">{authorName}</span>
          </div>
          {expanded ? (
            <div className="flex min-w-0 items-center gap-0.5 text-[12px] leading-4 text-muted-foreground">
              {isNote ? (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                  <Lock className="size-3" aria-hidden />
                  {t.pane.internalNote}
                </span>
              ) : (
                <>
                  {toLine && <span className="truncate">{toLine}</span>}
                  <EmailDetailsPopover addresses={addresses} date={created} />
                </>
              )}
            </div>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-1 text-[13px] text-muted-foreground">
              {isNote && (
                <>
                  <Lock className="size-3 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
                  <span className="sr-only">{t.pane.internalNote}: </span>
                </>
              )}
              <span className="truncate">{preview}</span>
            </div>
          )}
        </div>
        <div className="relative z-[1] flex flex-shrink-0 items-center">
          {message.pending === 'sending' ? (
            <span className="mr-1 text-[12px] text-muted-foreground">{t.pane.sending}</span>
          ) : (
            <MessageDate date={created} />
          )}
        </div>
      </div>
      {expanded && (
        <div className={cn('px-3 md:px-4 pt-0', newest ? 'pb-6' : 'pb-5')}>
          {message.body && (
            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
              <LinkifiedText text={message.body} />
            </div>
          )}
          {attachments.length > 0 && (
            <div className={cn('flex flex-wrap gap-2', message.body && 'mt-4 md:mt-6')}>
              {attachments.map((attachment) => (
                <AttachmentChip
                  key={attachment.url}
                  att={{
                    id: attachment.url,
                    fileName: attachment.name,
                    size: attachment.filesize,
                    contentType: attachment.contentType,
                  }}
                  onDownload={() => openAttachment(attachment.url)}
                />
              ))}
            </div>
          )}
          <MessageTranslation conversation={conversation} messages={messages} message={message} />
          {message.pending === 'failed' && (
            <p className="mt-2 text-[12px] text-destructive">
              {t.pane.notSent} ·{' '}
              <button type="button" className="underline underline-offset-2" onClick={() => onRetry(message)}>
                {t.pane.retry}
              </button>
              {' · '}
              <button type="button" className="underline underline-offset-2" onClick={() => onDiscard(message)}>
                {t.pane.discard}
              </button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
