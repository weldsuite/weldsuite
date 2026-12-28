import { describe, expect, it } from 'vitest';
import { meetingIdOfPath } from './use-weldmeet-sidebar-items';

describe('meetingIdOfPath', () => {
  it('reads the meeting of its own pages', () => {
    expect(meetingIdOfPath('/weldmeet/mtg_1')).toBe('mtg_1');
    expect(meetingIdOfPath('/weldmeet/mtg_1/room')).toBe('mtg_1');
  });

  it.each(['/weldmeet', '/weldmeet/new', '/weldmeet/upcoming', '/weldmeet/history', '/weldmeet/people', '/weldcall/x'])(
    'has none on %s',
    (path) => {
      expect(meetingIdOfPath(path)).toBeNull();
    },
  );
});
