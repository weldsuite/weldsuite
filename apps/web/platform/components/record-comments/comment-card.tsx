import { useState, type ReactNode } from 'react';
import { MoreVertical, X } from 'lucide-react';
import type { RecordCommentMessage } from '@weldsuite/app-api-client';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { MemberAvatar } from '@/components/member-avatar';
import { AVATAR_CLASS, MessageBubble, MessageRowFrame } from '@/app/weldchat/components/message-bubble';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import type { Language } from '@/lib/i18n/locales';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { CommentBody, CommentComposer, initials, type ComposerLabels, type Person } from './comment-parts';
import { fromChatContent } from './mentions';

/*
 * The editors' comment cards, as in Google Docs and Sheets: WeldDocs lays them
 * beside the pages, WeldSheets beside the commented cell. Their parts live
 * here so the editors keep one look.
 */

/**
 * A card's own buttons (resolve, …): shown while the pointer is over the
 * card, while the card or one of them has keyboard focus or its menu is open,
 * and always on a touch screen, which has no hover.
 */
export const CARD_ACTION =
  'opacity-0 transition-opacity group-hover/card:opacity-100 group-focus-visible/card:opacity-100 group-has-[:focus-visible]/card:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100';

/**
 * A discussion's card. `onPick` picks it (a click, Enter); `onLetGo` lets go
 * of it (Escape, unless a menu opened from it is what Escape closes).
 */
export function CommentCard({
  active = false,
  resolved = false,
  className,
  onPick,
  onLetGo,
  children,
}: {
  /** Picked: ringed. */
  active?: boolean;
  resolved?: boolean;
  className?: string;
  onPick?: () => void;
  onLetGo?: () => void;
  children: ReactNode;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      className={cn(
        'group/card rounded-lg border bg-card p-3 text-sm shadow-sm outline-none transition-shadow',
        active ? 'ring-2 ring-blue-500/60' : 'hover:shadow',
        resolved && 'opacity-70',
        className,
      )}
      onClick={onPick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onPick?.();
        if (e.key === 'Escape' && !(e.target as HTMLElement).closest('[role="menu"]')) onLetGo?.();
      }}
    >
      {children}
    </div>
  );
}

/** The card of a comment being written: who is writing over the box, as in Google Docs, and a close button. */
export function DraftCommentCard({
  me,
  youLabel,
  cancelLabel,
  onCancel,
  className,
  children,
}: {
  me: { id: string; name: string };
  youLabel: string;
  cancelLabel: string;
  onCancel: () => void;
  className?: string;
  /** The comment box. */
  children: ReactNode;
}) {
  return (
    <div className={cn('rounded-lg border bg-card p-3 shadow-md', className)}>
      <div className="mb-2 flex items-center gap-2">
        <MemberAvatar
          userId={me.id}
          name={me.name}
          className="size-7 shrink-0"
          fallbackClassName="bg-blue-600 text-xs font-medium text-white"
          fallback={initials(me.name)}
        />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{youLabel}</span>
        <button
          type="button"
          aria-label={cancelLabel}
          title={cancelLabel}
          onClick={onCancel}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
      {children}
    </div>
  );
}

export interface CommentMessageLabels {
  you: string;
  someone: string;
  edited: string;
  edit: string;
  delete: string;
  deleteThread: string;
  /** The box a message is edited in. */
  composer: ComposerLabels;
}

/** A message's time in its bubble: the time today, with the date before that. */
function bubbleTime(iso: string, language: string): { short: string; full: string } {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return { short: '', full: '' };
  const now = new Date();
  const today = at.toDateString() === now.toDateString();
  const short = new Intl.DateTimeFormat(getIntlLocale(language as Language), {
    ...(today ? {} : { month: 'short', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }),
    hour: 'numeric',
    minute: '2-digit',
  } as Intl.DateTimeFormatOptions).format(at);
  return { short, full: new Intl.DateTimeFormat(getIntlLocale(language as Language), { dateStyle: 'full', timeStyle: 'short' }).format(at) };
}

/** A message's ⋮ beside its bubble: shown while the pointer is on the message, or it has focus or is open. */
const MESSAGE_ACTION =
  'opacity-0 transition-opacity group-hover/msg:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100';

/**
 * One message of a discussion in WeldChat's bubble: yours blue on the right,
 * others' grey on the left; each with its author's name at its top and their
 * avatar beside it (yours too, unlike WeldChat), as comments are read one by
 * one. `first`: the discussion's first comment, which deletes the discussion.
 */
export function CommentMessage({
  message,
  people,
  names,
  labels,
  mine,
  canEdit,
  first,
  className,
  onDelete,
  onEdit,
}: {
  message: RecordCommentMessage;
  people: Person[];
  names: ReadonlyMap<string, string>;
  labels: CommentMessageLabels;
  /** Written by you: on the right, as "You". */
  mine: boolean;
  canEdit: boolean;
  first: boolean;
  className?: string;
  onDelete?: () => void;
  onEdit: (body: string) => Promise<unknown>;
}) {
  const { language } = useI18n();
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <div className={className}>
        <CommentComposer
          people={people}
          labels={labels.composer}
          initial={fromChatContent(message.content)}
          autoFocus
          onSubmit={async (body) => {
            await onEdit(body);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </div>
    );
  }
  const name = message.authorName || labels.someone;
  const time = bubbleTime(message.createdAt, language);
  const header = (
    <div className="flex flex-wrap items-center gap-x-2">
      <span className="text-sm font-semibold">{mine ? labels.you : name}</span>
      {message.isEdited && <span className="text-xs text-muted-foreground">{labels.edited}</span>}
    </div>
  );
  const menu = canEdit ? (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={labels.edit} className={`rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground ${MESSAGE_ACTION}`} onClick={(e) => e.stopPropagation()}>
          <MoreVertical className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onSelect={() => setEditing(true)}>{labels.edit}</DropdownMenuItem>
        {onDelete && <DropdownMenuItem onSelect={onDelete}>{first ? labels.deleteThread : labels.delete}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;
  return (
    <div className={cn('group/msg', className)}>
      <MessageRowFrame
        layout={mine ? 'mine' : 'theirs'}
        avatarBesideMine
        avatar={<MemberAvatar userId={message.authorId} name={name} picture={message.authorAvatar} className={AVATAR_CLASS} fallbackClassName="text-[12px] font-medium" />}
        first={
          <MessageBubble mine={mine} header={header} time={time.short} fullTime={time.full} content={message.content} aside={menu}>
            <CommentBody content={message.content} names={names} className="text-[15px] leading-6" />
          </MessageBubble>
        }
      />
    </div>
  );
}
