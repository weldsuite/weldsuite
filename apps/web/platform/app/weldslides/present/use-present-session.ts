import { useCallback, useEffect, useRef, useState } from 'react';
import type { Show } from '@weldsuite/app-api-client/schemas/presentations';
import type { ShowPos } from '@weldsuite/slides-renderer';
import { useStartShow, useUpdateShow } from '@/hooks/queries/use-presentation-show-queries';
import { openPresentChannel, type PresentChannel, type ScreenCover, type WindowRole } from './present-channel';

/** At most one position update per show every this many milliseconds; the newest wins. */
const PATCH_GAP_MS = 150;

export interface PresentSession {
  position: ShowPos | null;
  screen: ScreenCover;
  joinOpen: boolean;
  /** The laser pointer, in fractions of the slide. */
  laser: { x: number; y: number } | null;
  /** The audience show both windows steer, once started. */
  showId: string | null;
  ended: boolean;
  /** A move made in this window: shown, told to the other window and to the show. */
  navigate(position: ShowPos): void;
  setScreen(screen: ScreenCover): void;
  setLaser(laser: { x: number; y: number } | null): void;
  setJoinOpen(open: boolean): void;
  /** Starts the audience show (or returns the running one). */
  startAudienceShow(): Promise<Show>;
  /** Ends the show and tells the other window. */
  end(): Promise<void>;
  /** Adopt a show started elsewhere (a link with `?show=`). */
  adoptShow(showId: string | null): void;
}

interface Options {
  presentationId: string;
  role: WindowRole;
  /** Where this window starts when nothing else says: the first slide or the one asked for. */
  initial: ShowPos | null;
  showId?: string | null;
}

/**
 * The state the slideshow window and the presenter window share, kept in step
 * over the deck's `BroadcastChannel`. The window where a move happens is the
 * one that reports it to the show; the other only follows.
 */
export function usePresentSession({ presentationId, role, initial, showId: initialShowId = null }: Options): PresentSession {
  const [position, setPosition] = useState<ShowPos | null>(null);
  const [screen, setScreenState] = useState<ScreenCover>('none');
  const [joinOpen, setJoinOpenState] = useState(false);
  const [laser, setLaserState] = useState<{ x: number; y: number } | null>(null);
  const [showId, setShowId] = useState<string | null>(initialShowId);
  const [ended, setEnded] = useState(false);
  const channel = useRef<PresentChannel | null>(null);
  const touched = useRef(false);
  const state = useRef({ position, screen, showId, joinOpen });
  state.current = { position, screen, showId, joinOpen };
  const start = useStartShow(presentationId);
  const update = useUpdateShow();
  const updateRef = useRef(update.mutate);
  updateRef.current = update.mutate;

  const patch = useRef<{ pending: ShowPos | null; timer: ReturnType<typeof setTimeout> | null }>({ pending: null, timer: null });
  const flushPosition = useCallback(() => {
    const p = patch.current;
    p.timer = null;
    const id = state.current.showId;
    if (!p.pending || !id) return;
    const next = p.pending;
    p.pending = null;
    updateRef.current({ showId: id, input: { position: { slideId: next.slideId, step: next.step } } });
    p.timer = setTimeout(flushPosition, PATCH_GAP_MS);
  }, []);
  const reportPosition = useCallback(
    (next: ShowPos) => {
      patch.current.pending = next;
      if (patch.current.timer === null) flushPosition();
    },
    [flushPosition],
  );

  useEffect(() => {
    const c = openPresentChannel(presentationId);
    channel.current = c;
    const off = c.subscribe((m) => {
      switch (m.type) {
        case 'hello': {
          const s = state.current;
          if (s.position) c.post({ type: 'state', position: s.position, screen: s.screen, showId: s.showId, joinOpen: s.joinOpen });
          break;
        }
        case 'state':
          if (touched.current) break;
          setPosition(m.position);
          setScreenState(m.screen);
          setShowId((cur) => cur ?? m.showId);
          setJoinOpenState(m.joinOpen);
          break;
        case 'position':
          setPosition(m.position);
          break;
        case 'screen':
          setScreenState(m.screen);
          break;
        case 'laser':
          setLaserState(m.x === null || m.y === null ? null : { x: m.x, y: m.y });
          break;
        case 'show':
          setShowId(m.showId);
          break;
        case 'join':
          setJoinOpenState(m.open);
          break;
        case 'end':
          setEnded(true);
          break;
      }
    });
    c.post({ type: 'hello', from: role });
    return () => {
      off();
      c.close();
      channel.current = null;
    };
  }, [presentationId, role]);

  // Start where asked, unless the other window already said where the show is.
  useEffect(() => {
    if (!position && initial) setPosition(initial);
  }, [position, initial]);

  useEffect(
    () => () => {
      if (patch.current.timer !== null) clearTimeout(patch.current.timer);
    },
    [],
  );

  const navigate = useCallback(
    (next: ShowPos) => {
      touched.current = true;
      setPosition(next);
      channel.current?.post({ type: 'position', position: { slideId: next.slideId, step: next.step } });
      reportPosition(next);
    },
    [reportPosition],
  );

  const setScreen = useCallback((next: ScreenCover) => {
    setScreenState(next);
    channel.current?.post({ type: 'screen', screen: next });
  }, []);

  const setLaser = useCallback((next: { x: number; y: number } | null) => {
    setLaserState(next);
    channel.current?.post({ type: 'laser', x: next ? Math.min(1, Math.max(0, next.x)) : null, y: next ? Math.min(1, Math.max(0, next.y)) : null });
  }, []);

  const setJoinOpen = useCallback((open: boolean) => {
    setJoinOpenState(open);
    channel.current?.post({ type: 'join', open });
  }, []);

  const adoptShow = useCallback((id: string | null) => setShowId(id), []);

  const startAudienceShow = useCallback(async (): Promise<Show> => {
    const pos = state.current.position;
    const show = await start.mutateAsync({ kind: 'audience', slideId: pos?.slideId });
    setShowId(show.id);
    channel.current?.post({ type: 'show', showId: show.id });
    if (pos) updateRef.current({ showId: show.id, input: { position: { slideId: pos.slideId, step: pos.step } } });
    return show;
  }, [start]);

  const end = useCallback(async (): Promise<void> => {
    const id = state.current.showId;
    channel.current?.post({ type: 'end' });
    setEnded(true);
    if (id) await update.mutateAsync({ showId: id, input: { end: true } });
  }, [update]);

  return { position, screen, joinOpen, laser, showId, ended, navigate, setScreen, setLaser, setJoinOpen, startAudienceShow, end, adoptShow };
}
