import { useEffect, useReducer, useRef } from 'react';
import type { PollResult, Show, ShowEvent, ShowPollState, ShowPosition } from '@weldsuite/app-api-client/schemas/presentations';
import { useAuth } from '@/lib/auth';
import { ShowSocket } from './show-socket';

export interface ShowLiveState {
  position: ShowPosition | null;
  /** Poll state by poll id. */
  pollStates: Record<string, ShowPollState>;
  /** Latest totals by poll id. */
  results: Record<string, PollResult>;
  audience: number;
  ended: boolean;
  /** The deck changed under the show (its revision, for a refetch). */
  deckRevision: number | null;
  connected: boolean;
}

export const EMPTY_SHOW_LIVE: ShowLiveState = { position: null, pollStates: {}, results: {}, audience: 0, ended: false, deckRevision: null, connected: false };

export type ShowLiveAction = { type: 'event'; event: ShowEvent } | { type: 'show'; show: Show } | { type: 'results'; results: PollResult[] } | { type: 'status'; connected: boolean } | { type: 'reset' };

export function showLiveReducer(state: ShowLiveState, action: ShowLiveAction): ShowLiveState {
  switch (action.type) {
    case 'reset':
      return EMPTY_SHOW_LIVE;
    case 'status':
      return state.connected === action.connected ? state : { ...state, connected: action.connected };
    case 'show':
      return {
        ...state,
        position: action.show.position ?? state.position,
        pollStates: Object.fromEntries(action.show.pollStates.map((s) => [s.pollId, s])),
        ended: action.show.status === 'ended',
      };
    case 'results':
      return { ...state, results: { ...state.results, ...Object.fromEntries(action.results.map((r) => [r.pollId, r])) } };
    case 'event': {
      const e = action.event;
      switch (e.type) {
        case 'position':
          return { ...state, position: e.position };
        case 'poll':
          return { ...state, pollStates: { ...state.pollStates, [e.state.pollId]: e.state } };
        case 'votes':
          return { ...state, results: { ...state.results, [e.result.pollId]: e.result } };
        case 'audience':
          return { ...state, audience: e.count };
        case 'deck':
          return { ...state, deckRevision: e.revision };
        case 'ended':
          return { ...state, ended: true };
      }
    }
  }
}

/** A show's live state: the socket's events folded over what the records said. */
export function useShowLive(showId: string | null): { state: ShowLiveState; dispatch: (action: ShowLiveAction) => void } {
  const [state, dispatch] = useReducer(showLiveReducer, EMPTY_SHOW_LIVE);
  const { getToken } = useAuth();
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;

  useEffect(() => {
    dispatch({ type: 'reset' });
    if (!showId) return;
    const socket = new ShowSocket({
      showId,
      getToken: async () => (await tokenRef.current()) || null,
      onEvent: (event) => dispatch({ type: 'event', event }),
      onStatus: (connected) => dispatch({ type: 'status', connected }),
    });
    socket.start();
    return () => socket.stop();
  }, [showId]);

  return { state, dispatch };
}
