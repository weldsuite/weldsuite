import { useSyncExternalStore } from 'react';

/** The times chosen in the open quick-create card. */
export interface QuickCreateRangePreview {
  start: Date;
  end: Date;
  allDay: boolean;
}

/**
 * What is typed in the open quick-create card, so the preview block it leaves
 * on the time grid follows it live: the title instead of "(No title)", and the
 * date and times as they are changed in the card. A tiny external store: the
 * card and the grid views are far apart in the tree and the views are shared
 * with other callers, so this avoids threading a prop through all of them.
 */
let previewTitle = '';
let previewRange: QuickCreateRangePreview | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function setQuickCreatePreviewTitle(title: string): void {
  if (title === previewTitle) return;
  previewTitle = title;
  notify();
}

export function setQuickCreatePreviewRange(range: QuickCreateRangePreview | null): void {
  if (
    range === previewRange ||
    (range !== null &&
      previewRange !== null &&
      range.allDay === previewRange.allDay &&
      range.start.getTime() === previewRange.start.getTime() &&
      range.end.getTime() === previewRange.end.getTime())
  ) {
    return;
  }
  previewRange = range;
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getTitle(): string {
  return previewTitle;
}

function getRange(): QuickCreateRangePreview | null {
  return previewRange;
}

/** The title currently typed in the quick-create card ('' when none). */
export function useQuickCreatePreviewTitle(): string {
  return useSyncExternalStore(subscribe, getTitle, getTitle);
}

/** The times currently set in the quick-create card (null while no card is open). */
export function useQuickCreatePreviewRange(): QuickCreateRangePreview | null {
  return useSyncExternalStore(subscribe, getRange, getRange);
}
