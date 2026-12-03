import { describe, expect, it } from 'vitest';

import { renderEmail } from '../../render';
import { isWeldMeetUrl } from './event';

describe('isWeldMeetUrl', () => {
  it('recognises the EU install’s join page, test cluster included', () => {
    expect(isWeldMeetUrl('https://app.weldsuite.eu/w/ws_1/weldmeet/join/wm-abc-def')).toBe(true);
    expect(isWeldMeetUrl('https://app.test.weldsuite.eu/w/ws_1/weldmeet/join/wm-abc-def')).toBe(true);
    expect(isWeldMeetUrl('https://meet.weldsuite.eu/ws_1/wm-abc-def')).toBe(true);
  });

  it('keeps recognising Global’s .org hosts', () => {
    expect(isWeldMeetUrl('https://meet.weldsuite.org/r/abc')).toBe(true);
    expect(isWeldMeetUrl('https://meet-test.weldsuite.org/r/abc')).toBe(true);
    expect(isWeldMeetUrl('https://app.weldsuite.org/w/org_1/weldmeet/join/wm-abc')).toBe(true);
  });

  it('treats other links as third-party', () => {
    expect(isWeldMeetUrl('https://zoom.us/j/1')).toBe(false);
    expect(isWeldMeetUrl('https://meet.google.com/abc-defg-hij')).toBe(false);
    expect(isWeldMeetUrl('https://app.weldsuite.eu/weldcalendar')).toBe(false);
    expect(isWeldMeetUrl('https://weldsuite.eu/weldmeet/')).toBe(false);
    expect(isWeldMeetUrl('https://meet.weldsuite.eu.example.com/r/abc')).toBe(false);
    expect(isWeldMeetUrl('https://meet.notweldsuite.eu/r/abc')).toBe(false);
    expect(isWeldMeetUrl('not a url')).toBe(false);
  });
});

describe('calendar.event', () => {
  const invite = (meetingUrl: string) =>
    renderEmail('calendar.event', {
      kind: 'invite',
      organizerName: 'Sanne',
      title: 'Planning',
      startTime: '2026-10-12T13:00:00.000Z',
      meetingUrl,
    });

  it('labels a WeldMeet link on the EU install as a WeldMeet meeting', async () => {
    const out = await invite('https://app.weldsuite.eu/w/ws_1/weldmeet/join/wm-abc-def');
    expect(out.text).toContain('Join WeldMeet meeting');
  });

  it('labels a third-party link as a video call', async () => {
    const out = await invite('https://zoom.us/j/1');
    expect(out.text).not.toContain('Join WeldMeet meeting');
    expect(out.text).toContain('Join video meeting');
  });
});
