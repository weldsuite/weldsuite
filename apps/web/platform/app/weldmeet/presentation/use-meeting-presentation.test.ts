import { describe, expect, it } from 'vitest';
import { parsePresentStart, PRESENT_START } from './use-meeting-presentation';

describe('parsePresentStart', () => {
  it('reads a start announcement', () => {
    expect(parsePresentStart({ type: PRESENT_START, payload: { showId: 's', presentationId: 'p', name: 'Sam' } })).toEqual({ showId: 's', presentationId: 'p', presenterName: 'Sam' });
    expect(parsePresentStart({ type: PRESENT_START, payload: { showId: 's', presentationId: 'p' } })?.presenterName).toBe('');
  });

  it('drops other messages and malformed ones', () => {
    expect(parsePresentStart(null)).toBeNull();
    expect(parsePresentStart({ type: 'call:hand-raised', payload: {} })).toBeNull();
    expect(parsePresentStart({ type: PRESENT_START, payload: { showId: 's' } })).toBeNull();
    expect(parsePresentStart({ type: PRESENT_START, payload: { showId: 4, presentationId: 'p' } })).toBeNull();
  });
});
