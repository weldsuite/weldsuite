/**
 * The @-mention list of an internal note. The caret stays in the composer's
 * box, so the box's keys steer the list (`handleKey`).
 */

import { useRef, useState, type KeyboardEvent, type Ref, type RefObject } from 'react';
import { Loader2 } from 'lucide-react';
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from '@weldsuite/ui/components/command';
import { MemberAvatar } from '@/components/member-avatar';
import { useDeskWorkspaceMembers, type DeskWorkspaceMember } from '@/hooks/queries/use-desk-workspace-members';
import { useUser } from '@/lib/auth';
import { getTranslations } from '@/lib/i18n';
import {
  highlightAfterArrow,
  insertMention,
  mentionQueryAt,
  mentionedIn,
  type MentionQuery,
  type NoteMention,
} from './note-mentions';

const MAX_TEAMMATES = 6;

interface Options {
  /** Only internal notes have mentions. */
  enabled: boolean;
  body: string;
  setBody: (body: string) => void;
  /** Who was picked so far; kept with the draft, so a note finished later still notifies them. */
  picked: NoteMention[];
  setPicked: (picked: NoteMention[]) => void;
  boxRef: RefObject<HTMLTextAreaElement | null>;
}

function matching(members: DeskWorkspaceMember[], needle: string, self: string | undefined) {
  return members
    .filter(
      (m) =>
        m.userId !== self &&
        m.status?.toUpperCase() === 'ACTIVE' &&
        (m.name.toLowerCase().includes(needle) || m.email.toLowerCase().includes(needle)),
    )
    .slice(0, MAX_TEAMMATES);
}

export function useNoteMentions({ enabled, body, setBody, picked, setPicked, boxRef }: Options) {
  // The "@…" being typed and the highlighted teammate.
  const [query, setQuery] = useState<MentionQuery | null>(null);
  const [activeId, setActiveId] = useState('');
  // Where the "@" sat when Escape or a click outside closed the list, so it stays closed for that one.
  const dismissed = useRef<number | null>(null);
  const { user } = useUser();
  const members = useDeskWorkspaceMembers();

  const open = enabled && query !== null;
  const teammates = open ? matching(members.data ?? [], query.query.toLowerCase(), user?.id) : [];
  const active = teammates.find((m) => m.userId === activeId) ?? teammates[0];

  const close = () => {
    dismissed.current = query?.start ?? null;
    setQuery(null);
  };

  /** Reads the "@…" before the caret after typing or moving it; true when the list is up. */
  const track = (value: string, caret: number): boolean => {
    if (!enabled) return false;
    const found = mentionQueryAt(value, caret);
    if (!found) dismissed.current = null;
    const next = found && found.start !== dismissed.current ? found : null;
    setQuery((prev) => (prev?.start === next?.start && prev?.end === next?.end && prev?.query === next?.query ? prev : next));
    return next !== null;
  };

  const pick = (teammate: NoteMention) => {
    if (!query) return;
    const next = insertMention(body, query, teammate.name);
    setBody(next.text);
    setPicked([...picked, { userId: teammate.userId, name: teammate.name }]);
    setQuery(null);
    // After React has written the new text, which would otherwise move the caret to the end.
    requestAnimationFrame(() => {
      boxRef.current?.focus();
      boxRef.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  /** The box's keys while the list is up; true when the key was the list's. */
  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return true;
    }
    if (!active) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const at = teammates.findIndex((m) => m.userId === active.userId);
      setActiveId(teammates[highlightAfterArrow(at, e.key === 'ArrowDown', teammates.length)].userId);
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      pick(active);
      return true;
    }
    return false;
  };

  const reset = () => setQuery(null);

  return {
    open,
    teammates,
    activeId: active?.userId ?? '',
    setActiveId,
    isLoading: members.isLoading,
    track,
    pick,
    close,
    handleKey,
    reset,
    /** Who the note as written notifies. */
    mentioned: () => (enabled ? mentionedIn(body, picked) : []),
  };
}

export function NoteMentionList({
  mentions,
  listRef,
}: Readonly<{ mentions: ReturnType<typeof useNoteMentions>; listRef: Ref<HTMLDivElement> }>) {
  const t = getTranslations('deskInbox2');
  return (
    <Command
      shouldFilter={false}
      value={mentions.activeId}
      onValueChange={mentions.setActiveId}
      label={t.composer.mentionsSearchPlaceholder}
    >
      <CommandList ref={listRef} className="max-h-72">
        {mentions.isLoading ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <CommandEmpty>{t.composer.mentionsEmpty}</CommandEmpty>
        )}
        {mentions.teammates.length > 0 && (
          <CommandGroup>
            {mentions.teammates.map((m) => (
              <CommandItem
                key={m.userId}
                value={m.userId}
                // The press must not take the caret out of the box.
                onMouseDown={(e) => e.preventDefault()}
                onSelect={() => mentions.pick(m)}
                className="flex items-center gap-2"
              >
                <MemberAvatar
                  userId={m.userId}
                  name={m.name}
                  picture={m.picture}
                  className="h-5 w-5"
                  fallbackClassName="text-[10px]"
                />
                <span className="truncate">{m.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  );
}
