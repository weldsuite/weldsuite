import { describe, expect, it } from 'vitest';
import { channelName, parsePresentMessage } from './present-channel';

describe('present channel', () => {
  it('names the channel per deck', () => {
    expect(channelName('p_1')).toBe('weldslides-present:p_1');
  });

  it('accepts well formed messages', () => {
    expect(parsePresentMessage({ type: 'hello', from: 'present' })).toEqual({ type: 'hello', from: 'present' });
    expect(parsePresentMessage({ type: 'position', position: { slideId: 's1', step: 2 } })).toEqual({ type: 'position', position: { slideId: 's1', step: 2 } });
    expect(parsePresentMessage({ type: 'screen', screen: 'black' })).toEqual({ type: 'screen', screen: 'black' });
    expect(parsePresentMessage({ type: 'laser', x: 0.5, y: null })).toEqual({ type: 'laser', x: 0.5, y: null });
    expect(parsePresentMessage({ type: 'end' })).toEqual({ type: 'end' });
  });

  it('drops anything else', () => {
    expect(parsePresentMessage(null)).toBeNull();
    expect(parsePresentMessage('x')).toBeNull();
    expect(parsePresentMessage({ type: 'position', position: { slideId: 's1', step: -1 } })).toBeNull();
    expect(parsePresentMessage({ type: 'position', position: { slideId: 's1', step: 1.5 } })).toBeNull();
    expect(parsePresentMessage({ type: 'screen', screen: 'red' })).toBeNull();
    expect(parsePresentMessage({ type: 'laser', x: 2, y: 0 })).toBeNull();
    expect(parsePresentMessage({ type: 'hello', from: 'audience' })).toBeNull();
    expect(parsePresentMessage({ type: 'nope' })).toBeNull();
  });

  it('reads a full state', () => {
    const state = { type: 'state', position: { slideId: 's1', step: 0 }, screen: 'none', showId: null, joinOpen: false };
    expect(parsePresentMessage(state)).toEqual(state);
    expect(parsePresentMessage({ ...state, joinOpen: 'yes' })).toBeNull();
  });
});
