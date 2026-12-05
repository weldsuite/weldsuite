import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Presenting a deck in a call. The presenter starts a `meeting` show and tells
 * everyone in the call over the call's own data channel (LiveKit data
 * messages, reached through `participants.broadcastMessage`); each participant's
 * stage then switches to the deck and follows the show's socket for the
 * position. A participant who joins late asks, and the presenter answers.
 */

export const PRESENT_START = 'call:present:start';
export const PRESENT_END = 'call:present:end';
export const PRESENT_SYNC = 'call:present:sync';

export interface MeetingShow {
  showId: string;
  presentationId: string;
  presenterName: string;
}

export interface MeetingPresentation {
  /** The deck being presented in the call, if any. */
  current: MeetingShow | null;
  /** This person is the one presenting. */
  isPresenter: boolean;
  /** The stage is on screen (a participant may step back to the call and return). */
  viewing: boolean;
  setViewing(viewing: boolean): void;
  /** Tell the call a show has started. */
  announce(show: Omit<MeetingShow, 'presenterName'>): void;
  /** Tell the call the presentation is over. */
  stop(): void;
}

/** The part of the call's meeting object this hook uses. */
export interface CallBus {
  participants?: {
    broadcastMessage?: (type: string, payload: Record<string, string>) => unknown;
    on?: (event: string, handler: (msg: unknown) => void) => void;
    off?: (event: string, handler: (msg: unknown) => void) => void;
  };
  self?: { name?: string | null };
}

interface Broadcast {
  type: string;
  payload?: Record<string, unknown>;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** A call message as a show announcement; null for anything else (or a malformed one). */
export function parsePresentStart(msg: unknown): MeetingShow | null {
  const m = msg as Broadcast | null;
  if (!m || m.type !== PRESENT_START) return null;
  const showId = str(m.payload?.showId);
  const presentationId = str(m.payload?.presentationId);
  if (!showId || !presentationId) return null;
  return { showId, presentationId, presenterName: str(m.payload?.name) ?? '' };
}

export function useMeetingPresentation(meeting: CallBus | null | undefined): MeetingPresentation {
  const [current, setCurrent] = useState<MeetingShow | null>(null);
  const [isPresenter, setIsPresenter] = useState(false);
  const [viewing, setViewing] = useState(false);
  const state = useRef({ current, isPresenter });
  state.current = { current, isPresenter };

  const send = useCallback(
    (type: string, payload: Record<string, string>) => {
      try {
        void meeting?.participants?.broadcastMessage?.(type, payload);
      } catch (err) {
        console.error('[WeldMeet] present broadcast failed:', err);
      }
    },
    [meeting],
  );

  useEffect(() => {
    const bus = meeting?.participants;
    if (!bus?.on) return;
    const handler = (msg: unknown) => {
      const m = msg as Broadcast | null;
      if (!m) return;
      const started = parsePresentStart(m);
      if (started) {
        setCurrent(started);
        setIsPresenter(false);
        setViewing(true);
        return;
      }
      if (m.type === PRESENT_END) {
        const id = str(m.payload?.showId);
        if (!id || id === state.current.current?.showId) {
          setCurrent(null);
          setIsPresenter(false);
          setViewing(false);
        }
        return;
      }
      if (m.type === PRESENT_SYNC) {
        const s = state.current;
        if (s.isPresenter && s.current) send(PRESENT_START, { showId: s.current.showId, presentationId: s.current.presentationId, name: s.current.presenterName });
      }
    };
    try {
      bus.on('broadcastedMessage', handler);
    } catch (err) {
      console.error('[WeldMeet] subscribe to presentation messages failed:', err);
    }
    // Someone may already be presenting.
    send(PRESENT_SYNC, {});
    return () => {
      try {
        bus.off?.('broadcastedMessage', handler);
      } catch {
        // Already gone with the call.
      }
    };
  }, [meeting, send]);

  const announce = useCallback(
    (show: Omit<MeetingShow, 'presenterName'>) => {
      const presenterName = meeting?.self?.name ?? '';
      setCurrent({ ...show, presenterName });
      setIsPresenter(true);
      setViewing(true);
      send(PRESENT_START, { showId: show.showId, presentationId: show.presentationId, name: presenterName });
    },
    [meeting, send],
  );

  const stop = useCallback(() => {
    const s = state.current.current;
    if (s) send(PRESENT_END, { showId: s.showId });
    setCurrent(null);
    setIsPresenter(false);
    setViewing(false);
  }, [send]);

  return { current, isPresenter, viewing, setViewing, announce, stop };
}
