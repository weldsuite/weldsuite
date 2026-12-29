/**
 * The work an agent shows in a chat (ADR AGENT-021): a spreadsheet, a
 * presentation or a board, opened next to the conversation. The chat's page
 * wraps itself in a `WorkProvider`; cards, links to cells and change lines in
 * the replies talk to it, and `WorkPanel` shows what is open. Without a
 * provider a card opens the item's own page and links to cells are plain text.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CellRef, WorkChangeVisual, WorkKind, WorkPoint, WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { openSheets } from '@/app/weldsheets/editor/open-sheets';
import { openDecks } from '@/app/weldslides/editor/open-decks';
import { useOpenEditor } from '@/lib/open-editors';
import type { WorkChat } from './lead';
import { pointAtCells, putCells, type ChangeOutcome } from './sheet-places';

/** `side`: next to the chat. `full`: all of the page, the chat folded away. */
export type WorkMode = 'side' | 'full';

/** Somewhere in a piece of work: cells of a spreadsheet, a slide. */
export interface WorkPlace {
  cells?: readonly Partial<CellRef>[];
  slide?: number;
  /** The agent that points, in a chat with several. */
  by?: string;
}

export type WorkRef = Pick<WorkVisual, 'kind' | 'id'> & { title?: string };

interface Target {
  kind: WorkKind;
  id: string;
  place: WorkPlace;
}

export interface WorkContextValue {
  agentName: string;
  /** What is open next to the chat. */
  open: WorkVisual | null;
  mode: WorkMode;
  setMode: (mode: WorkMode) => void;
  /** Everything the chat showed, newest first, each item once. */
  items: readonly WorkVisual[];
  setItems: (items: readonly WorkVisual[]) => void;
  /** Whether the item is on screen: in the panel, or on the page behind the chat. */
  isShowing: (work: WorkRef) => boolean;
  /** Opens a piece of work, at its first point or at `place`. */
  show: (work: WorkVisual, place?: WorkPlace) => void;
  close: () => void;
  /** Which of the open work's points the person is at. */
  step: number;
  goToStep: (step: number) => void;
  /** Points at cells, opening the spreadsheet they are in first. */
  pointAt: (work: WorkRef, place: WorkPlace) => void;
  /** The chat behind the work, for the agent to lead from; null where there is none to talk to (a channel). */
  chat: WorkChat | null;
  setChat: (chat: WorkChat | null) => void;
  /** Puts the cells of a change back, or in again. */
  putBack: (changes: readonly WorkChangeVisual[], to: 'before' | 'after') => Promise<ChangeOutcome>;
}

const WorkContext = createContext<WorkContextValue | null>(null);

/** The chat's work, or null where nothing can open next to it. */
export function useWork(): WorkContextValue | null {
  return useContext(WorkContext);
}

/** How long a change waits for its spreadsheet to open. */
const OPEN_WAIT_MS = 20_000;

/** The controller of a sheet that is opening, or null when it never does. */
function whenOpen(id: string) {
  const now = openSheets.get(id);
  if (now) return Promise.resolve(now);
  return new Promise<ReturnType<typeof openSheets.get> | null>((resolve) => {
    const done = (controller: ReturnType<typeof openSheets.get> | null) => {
      unsubscribe();
      window.clearTimeout(timer);
      // Its edit rights are set in the same commit, just after it registers.
      window.setTimeout(() => resolve(controller), 0);
    };
    const unsubscribe = openSheets.subscribe(() => {
      const controller = openSheets.get(id);
      if (controller) done(controller);
    });
    const timer = window.setTimeout(() => done(null), OPEN_WAIT_MS);
  });
}

export function placeOfPoint(point: WorkPoint | undefined): WorkPlace | null {
  if (point?.range) return { cells: [{ tab: point.tab, range: point.range }] };
  if (point?.slide) return { slide: point.slide };
  return null;
}

const isOnPage = (work: WorkRef) =>
  (work.kind === 'sheet' && !!openSheets.get(work.id)) || (work.kind === 'presentation' && !!openDecks.get(work.id));

export function WorkProvider({ agentName, children }: Readonly<{ agentName: string; children: ReactNode }>) {
  const [open, setOpen] = useState<WorkVisual | null>(null);
  const [mode, setMode] = useState<WorkMode>('side');
  const [items, setListed] = useState<readonly WorkVisual[]>([]);
  const [chat, setChat] = useState<WorkChat | null>(null);
  const [step, setStep] = useState(0);
  const [target, setTarget] = useState<Target | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const sheet = useOpenEditor(openSheets, target?.kind === 'sheet' ? target.id : null);
  const deck = useOpenEditor(openDecks, target?.kind === 'presentation' ? target.id : null);

  // Points where it was asked to, also when the item is still opening.
  useEffect(() => {
    if (!target) return;
    if (sheet && target.place.cells) pointAtCells(sheet, target.place.cells, target.place.by ?? agentName);
    if (deck && target.place.slide) {
      const slide = deck.p.slides()[target.place.slide - 1];
      if (slide) deck.goToSlide(slide.id);
    }
  }, [target, sheet, deck, agentName]);
  // Nothing is pointed at once the chat is gone.
  useEffect(() => () => sheet?.pointAt(null), [sheet]);

  // The chat lists its work on every render of its replies; only a real change counts.
  const setItems = useCallback(
    (next: readonly WorkVisual[]) => setListed((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next)),
    [],
  );

  const isShowing = useCallback(
    (work: WorkRef) => (open?.kind === work.kind && open.id === work.id) || (!open && isOnPage(work)),
    [open],
  );

  const show = useCallback((work: WorkVisual, place?: WorkPlace) => {
    const current = openRef.current;
    const elsewhere = isOnPage(work) && current?.id !== work.id;
    // Open on the page behind the chat already: it is shown there.
    if (!elsewhere) setOpen(work);
    setStep(0);
    const at = place?.cells || place?.slide ? place : placeOfPoint(work.points?.[0]);
    setTarget(at ? { kind: work.kind, id: work.id, place: { ...at, by: place?.by } } : null);
  }, []);

  const close = useCallback(() => {
    setOpen(null);
    setMode('side');
    setTarget(null);
  }, []);

  const goToStep = useCallback((next: number) => {
    const work = openRef.current;
    const point = work?.points?.[next];
    if (!work || !point) return;
    setStep(next);
    const at = placeOfPoint(point);
    if (at) setTarget((now) => ({ kind: work.kind, id: work.id, place: { ...at, by: now?.place.by } }));
  }, []);

  const pointAt = useCallback(
    (work: WorkRef, place: WorkPlace) => {
      const known = itemsRef.current.find((item) => item.kind === work.kind && item.id === work.id);
      const shown = openRef.current?.id === work.id || isOnPage(work);
      if (!shown) show(known ?? { type: 'work', ...work }, place);
      else setTarget({ kind: work.kind, id: work.id, place });
    },
    [show],
  );

  const putBack = useCallback(
    async (changes: readonly WorkChangeVisual[], to: 'before' | 'after'): Promise<ChangeOutcome> => {
      const [first] = changes;
      if (!first) return 'gone';
      pointAt({ kind: 'sheet', id: first.id, title: first.title }, { cells: changes });
      const controller = await whenOpen(first.id);
      return controller ? putCells(controller, changes, to) : 'gone';
    },
    [pointAt],
  );

  const value = useMemo<WorkContextValue>(
    () => ({ agentName, open, mode, setMode, items, setItems, isShowing, show, close, step, goToStep, pointAt, chat, setChat, putBack }),
    [agentName, open, mode, items, setItems, isShowing, show, close, step, goToStep, pointAt, chat, putBack],
  );
  return <WorkContext.Provider value={value}>{children}</WorkContext.Provider>;
}
