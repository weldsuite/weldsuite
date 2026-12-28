'use client';

import React, { useEffect, useRef, useState } from 'react';
import { subtaskDrafts } from '@/lib/unsent-drafts';
import { Input } from '@weldsuite/ui/components/input';

interface InlineSubtaskInputProps {
  placeholder: string;
  /** Where a title that isn't submitted yet waits while another task is open. Mount the field per key. */
  draftKey: string;
  /**
   * Called with the trimmed, non-empty title when the user presses Enter. The
   * field then clears and keeps focus so the next subtask can be typed straight
   * away (Linear/Asana-style rapid entry).
   */
  onSubmit: (title: string) => void;
  /** Called when the user presses Escape, or leaves the field while empty. */
  onCancel: () => void;
}

/**
 * Inline title field for "Add subtask". Nothing is created until the user
 * presses Enter with a non-blank title; the field then stays open for the next
 * title. Escape (or blurring an empty field) closes it without creating
 * anything.
 *
 * Focus is taken explicitly on mount. The task chat composer next to the
 * panel grabs focus whenever its channel resolves, so relying on the browser
 * alone would let typed characters land in the chat instead.
 */
export function InlineSubtaskInput({ placeholder, draftKey, onSubmit, onCancel }: Readonly<InlineSubtaskInputProps>) {
  const [title, setTitle] = useState(() => subtaskDrafts.read(draftKey) ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  // Set once the field has been cancelled, so Escape + blur only close it once.
  const doneRef = useRef(false);

  // A title that came back with its task doesn't take focus: nobody asked for the field just now.
  const cameBackRef = useRef(title !== '');

  useEffect(() => {
    if (!cameBackRef.current) inputRef.current?.focus();
  }, []);

  const changeTitle = (next: string) => {
    setTitle(next);
    subtaskDrafts.keep(draftKey, next.trim() ? next : null);
  };

  const submit = () => {
    const trimmed = title.trim();
    if (!trimmed || doneRef.current) return;
    // Clear synchronously so a quick second Enter can't submit the same title twice.
    changeTitle('');
    onSubmit(trimmed);
    inputRef.current?.focus();
  };

  const cancel = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    subtaskDrafts.keep(draftKey, null);
    onCancel();
  };

  return (
    <Input
      ref={inputRef}
      value={title}
      placeholder={placeholder}
      aria-label={placeholder}
      autoComplete="off"
      className="h-8 text-sm"
      onChange={(e) => changeTitle(e.target.value)}
      onKeyDown={(e) => {
        // Keep the keystroke inside the field: panel/global shortcuts and the
        // surrounding chat must never see it.
        e.stopPropagation();
        if (e.key === 'Enter') {
          // Ignore the Enter that confirms an IME composition.
          if (e.nativeEvent.isComposing) return;
          e.preventDefault();
          submit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        }
      }}
      onBlur={() => {
        if (!title.trim()) cancel();
      }}
    />
  );
}
