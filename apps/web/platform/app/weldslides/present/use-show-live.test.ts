import { describe, expect, it } from 'vitest';
import { EMPTY_SHOW_LIVE, showLiveReducer } from './use-show-live';

describe('showLiveReducer', () => {
  it('folds the events of a show', () => {
    let s = showLiveReducer(EMPTY_SHOW_LIVE, { type: 'event', event: { type: 'position', position: { slideId: 's2', step: 1 } } });
    expect(s.position).toEqual({ slideId: 's2', step: 1 });
    s = showLiveReducer(s, { type: 'event', event: { type: 'poll', state: { pollId: 'p', open: true, showResults: false } } });
    expect(s.pollStates.p).toEqual({ pollId: 'p', open: true, showResults: false });
    s = showLiveReducer(s, { type: 'event', event: { type: 'votes', result: { pollId: 'p', slideId: 's2', responses: 2, counts: { a: 2 } } } });
    expect(s.results.p?.responses).toBe(2);
    s = showLiveReducer(s, { type: 'event', event: { type: 'audience', count: 7 } });
    expect(s.audience).toBe(7);
    s = showLiveReducer(s, { type: 'event', event: { type: 'ended' } });
    expect(s.ended).toBe(true);
  });

  it('keeps state while the status only repeats, and resets', () => {
    const connected = showLiveReducer(EMPTY_SHOW_LIVE, { type: 'status', connected: true });
    expect(showLiveReducer(connected, { type: 'status', connected: true })).toBe(connected);
    expect(showLiveReducer(connected, { type: 'reset' })).toBe(EMPTY_SHOW_LIVE);
  });

  it('starts from the show record and merges totals', () => {
    const show = {
      id: 'sh',
      presentationId: 'p',
      kind: 'audience' as const,
      status: 'live' as const,
      joinCode: '12345678',
      joinUrl: null,
      position: { slideId: 's1', step: 0 },
      polls: [],
      pollStates: [{ pollId: 'p', open: false, showResults: true }],
      peakAudience: 0,
      startedById: null,
      startedAt: '2026-12-04T10:00:00Z',
      endedAt: null,
    };
    let s = showLiveReducer(EMPTY_SHOW_LIVE, { type: 'show', show });
    expect(s.position).toEqual({ slideId: 's1', step: 0 });
    expect(s.pollStates.p?.showResults).toBe(true);
    s = showLiveReducer(s, { type: 'results', results: [{ pollId: 'p', slideId: 's1', responses: 1, counts: { a: 1 } }] });
    s = showLiveReducer(s, { type: 'results', results: [{ pollId: 'q', slideId: 's1', responses: 4, counts: {} }] });
    expect(Object.keys(s.results).sort()).toEqual(['p', 'q']);
  });
});
