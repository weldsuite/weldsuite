import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { AtSign, X } from 'lucide-react';
import type { RecordCommentMessage } from '@weldsuite/app-api-client';
import { ComposerActions, ComposerFrame, ComposerSendButton, composerFieldClass, composerIconButtonClass } from '@weldsuite/ui/components/composer';
import { MemberAvatar } from '@/components/member-avatar';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { CHAT_TOKEN, tokenLabel } from './mentions';

/** Someone who can be mentioned. */
export interface Person {
  id: string;
  name: string;
}

export interface ComposerLabels {
  placeholder: string;
  submit: string;
  cancel: string;
  noMatch: string;
}

/**
 * A comment box, the chat composer as the WeldAgent panel has it: the field
 * on top, growing with the text, and under it @ (mention someone) at the
 * start, cancel and send at the end. Enter posts and Shift+Enter starts a
 * new line, as in WeldChat; typing @ offers the people to mention. While
 * `onSubmit` runs the box waits; when it fails the text stays.
 */
export function CommentComposer({
  people,
  labels,
  initial = '',
  autoFocus,
  onSubmit,
  onCancel,
  cancelButton = true,
  keepTextOnEscape = false,
}: {
  people: Person[];
  labels: ComposerLabels;
  initial?: string;
  autoFocus?: boolean;
  onSubmit: (body: string) => Promise<unknown>;
  /** Escape, and the × beside send. */
  onCancel?: () => void;
  /** false: no × beside send, the caller has its own (Escape still cancels). */
  cancelButton?: boolean;
  /** Escape cancels only an empty box, so nothing typed is lost (a reply box that goes with its card). */
  keepTextOnEscape?: boolean;
}) {
  const { t } = useI18n();
  const mentionLabel = t.weldchat.messageInput.mentionSomeone;
  const [body, setBody] = useState(initial);
  const [query, setQuery] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const matches = useMemo(() => {
    if (query === null) return [];
    const q = query.toLowerCase();
    return people.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 6);
  }, [people, query]);

  /** Where the caret goes once the text a mention changed is in the field. */
  const caretAfter = useRef<number | null>(null);

  // The field grows with the text, up to the composer's 200px, then scrolls.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    if (caretAfter.current !== null) {
      el.focus();
      el.setSelectionRange(caretAfter.current, caretAfter.current);
      caretAfter.current = null;
    }
  }, [body]);

  /** A click on the box's empty parts goes to the field. */
  const focusField = (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest('button')) ref.current?.focus();
  };

  const update = (value: string) => {
    setBody(value);
    const caret = ref.current?.selectionStart ?? value.length;
    const m = /@([^\s@[\]()]*)$/.exec(value.slice(0, caret));
    setQuery(m && people.length ? m[1]! : null);
  };

  const mention = (p: Person) => {
    const el = ref.current;
    const caret = el?.selectionStart ?? body.length;
    const before = body.slice(0, caret).replace(/@[^\s@[\]()]*$/, '');
    const token = `@[${p.name.replace(/[[\]]/g, '')}](${p.id}) `;
    caretAfter.current = before.length + token.length;
    setBody(before + token + body.slice(caret));
    setQuery(null);
    el?.focus();
  };

  /** The @ button: an @ at the caret (after a space), and the people to pick from. */
  const startMention = () => {
    const el = ref.current;
    const caret = el?.selectionStart ?? body.length;
    const before = body.slice(0, caret);
    const at = before && !/\s$/.test(before) ? ' @' : '@';
    caretAfter.current = caret + at.length;
    setBody(before + at + body.slice(caret));
    setQuery('');
    el?.focus();
  };

  const submit = async () => {
    if (!body.trim() || busy) return;
    setBusy(true);
    try {
      await onSubmit(body);
      setBody('');
      setQuery(null);
    } catch {
      // The caller says what went wrong; the text stays to try again.
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    // Enter picks the first person offered while mentioning, else sends; Shift+Enter starts a new line.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (matches.length && !e.ctrlKey && !e.metaKey) mention(matches[0]!);
      else void submit();
    } else if (e.key === 'Escape') {
      if (query !== null) setQuery(null);
      else if (!keepTextOnEscape || !body.trim()) onCancel?.();
    }
  };

  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      {/* Tighter than the WeldAgent box: 8px frame, so the send button's corner follows the frame's, and the text in line with the @. */}
      <ComposerFrame disabled={busy} onClick={focusField} className="[--composer-pad:8px]">
        <textarea
          ref={ref}
          value={body}
          placeholder={labels.placeholder}
          aria-label={labels.placeholder}
          autoFocus={autoFocus}
          rows={1}
          maxLength={10_000}
          disabled={busy}
          onChange={(e) => update(e.target.value)}
          onKeyDown={onKeyDown}
          className={cn(composerFieldClass, 'pl-[calc(var(--composer-pad)+8px)]')}
        />
        <ComposerActions>
          <div className="flex min-w-0 items-center gap-0.5">
            {people.length > 0 && (
              <button
                type="button"
                aria-label={mentionLabel}
                title={mentionLabel}
                disabled={busy}
                onClick={startMention}
                className={cn('flex items-center justify-center', composerIconButtonClass)}
              >
                <AtSign className="size-[18px]" aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-0.5">
            {onCancel && cancelButton && (
              <button
                type="button"
                aria-label={labels.cancel}
                title={labels.cancel}
                disabled={busy}
                onClick={onCancel}
                className={cn('flex items-center justify-center', composerIconButtonClass)}
              >
                <X className="size-[18px]" aria-hidden="true" />
              </button>
            )}
            <ComposerSendButton type="button" label={labels.submit} canSend={!!body.trim()} isSending={busy} disabled={busy} onClick={() => void submit()} />
          </div>
        </ComposerActions>
      </ComposerFrame>
      {query !== null && (
        <div className="absolute left-0 right-0 top-full z-20 mt-1 rounded-md border bg-popover p-1 text-sm shadow-md">
          {matches.length === 0 && <div className="px-2 py-1 text-muted-foreground">{labels.noMatch}</div>}
          {matches.map((p) => (
            <button key={p.id} type="button" className="block w-full truncate rounded px-2 py-1 text-left hover:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => mention(p)}>
              {p.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A comment's text, its mentions shown as names. */
export function CommentBody({ content, names, className }: { content: string; names?: ReadonlyMap<string, string>; className?: string }) {
  const parts: (string | { label: string; key: number })[] = [];
  let last = 0;
  for (const m of content.matchAll(CHAT_TOKEN)) {
    parts.push(content.slice(last, m.index), { label: tokenLabel(m[1]!, names), key: m.index! });
    last = m.index! + m[0].length;
  }
  parts.push(content.slice(last));
  return (
    <p className={cn('whitespace-pre-wrap break-words text-sm', className)}>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : (
          <span key={`${p.key}-${i}`} className="rounded bg-primary/10 px-0.5 font-medium text-primary">
            @{p.label}
          </span>
        ),
      )}
    </p>
  );
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  );
}

/** A comment's author: their current profile picture, else their initials. */
export function CommentAuthorAvatar({
  message,
}: Readonly<{ message: Pick<RecordCommentMessage, 'authorId' | 'authorName' | 'authorAvatar'> }>) {
  return (
    <MemberAvatar
      userId={message.authorId}
      name={message.authorName}
      picture={message.authorAvatar}
      className="mt-0.5 size-6 shrink-0"
      aria-hidden
      fallbackClassName="bg-primary/10 text-[10px] font-semibold text-primary"
      fallback={initials(message.authorName)}
    />
  );
}
