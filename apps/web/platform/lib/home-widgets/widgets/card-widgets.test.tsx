import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { ReactNode } from 'react';

type Query = { data?: unknown; isLoading: boolean; isError: boolean; refetch: () => void };

const m = vi.hoisted(() => ({
  calls: {} as Record<string, unknown>,
  files: {} as Record<string, unknown>,
  channels: {} as Record<string, unknown>,
  meetings: {} as Record<string, unknown>,
}));

vi.mock('@/hooks/queries/use-voip-calls-queries', () => ({ useVoipCalls: () => m.calls }));
vi.mock('@/hooks/queries/use-drive-queries', () => ({ useDriveFiles: () => m.files }));
vi.mock('@/hooks/queries/use-weldmeet-queries', () => ({ useMeetings: () => m.meetings }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useChannels: () => m.channels,
  useWorkspaceMembers: () => ({ data: { data: [{ userId: 'user_1', name: 'Eva Jansen' }] } }),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return {
    useI18n: () => ({ t: locale, language: 'en', format: (text: string) => text, plural: (_: number, forms: { other: string }) => forms.other }),
  };
});
vi.mock('@/lib/router', () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a> }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

import { weldcallHistoryWidget } from './weldcall-history';
import { weldchatChannelsWidget } from './weldchat-channels';
import { welddriveRecentWidget } from './welddrive-recent';
import { weldmeetHistoryWidget } from './weldmeet-history';
import { weldmeetUpcomingWidget } from './weldmeet-upcoming';

const loaded = (rows: unknown[]): Query => ({ data: { data: rows }, isLoading: false, isError: false, refetch: vi.fn() });
const settings = { maxCount: 10 };

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
});

describe('widgets read what the server sends (TASK-991)', () => {
  it('shows how long a call took and that it was recorded', () => {
    m.calls = loaded([
      { id: 'c1', direction: 'inbound', fromNumber: '+31201234567', toNumber: '+3228081234', duration: 600, isRecorded: true, status: 'completed' },
    ]);
    render(<weldcallHistoryWidget.HomeRender settings={settings} />);
    expect(screen.getByText('10:00')).toBeInTheDocument();
    expect(screen.getByText(en.weldsuiteHome.cards.callRecorded)).toBeInTheDocument();
  });

  it('shows the size of a file and who uploaded it', () => {
    m.files = loaded([{ id: 'f1', name: 'offer.pdf', fileSize: 320 * 1024, uploadedById: 'user_1' }]);
    render(<welddriveRecentWidget.HomeRender settings={settings} />);
    expect(screen.getByText('320 KB')).toBeInTheDocument();
    expect(screen.getByText('Eva Jansen')).toBeInTheDocument();
  });

  it('counts the people on a meeting', () => {
    m.meetings = loaded([{ id: 'm1', title: 'Kickoff', attendees: [{}, {}, {}], status: 'scheduled' }]);
    render(<weldmeetUpcomingWidget.HomeRender settings={settings} />);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('shows who joined a past meeting, how long it ran and that it was recorded', () => {
    m.meetings = loaded([
      {
        id: 'm1',
        title: 'Retro',
        meetingType: 'video',
        organizer: { userId: 'u1', name: 'Eva' },
        attendees: [],
        lastSession: {
          duration: 3720,
          startedAt: '2026-01-05T10:00:00Z',
          recordingStatus: 'ready',
          participants: ['u1', 'u2', 'u3', 'u4', 'u5'].map((userId) => ({ userId, userName: userId })),
        },
      },
    ]);
    render(<weldmeetHistoryWidget.HomeRender settings={settings} />);
    expect(screen.getByText('1h 2m')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
    expect(screen.getByText(en.weldsuiteHome.cards.meetRecorded)).toBeInTheDocument();
  });

  it('starts a channel message without a loose colon', () => {
    m.channels = loaded([{ id: 'ch1', name: 'general', lastMessagePreview: 'Lunch at twelve' }]);
    render(<weldchatChannelsWidget.HomeRender settings={settings} />);
    expect(screen.getByText('Lunch at twelve').textContent).toBe('Lunch at twelve');
  });
});

describe('a widget whose data did not load (TASK-949)', () => {
  it('offers to try again instead of saying there is nothing', () => {
    const refetch = vi.fn();
    m.calls = { data: undefined, isLoading: false, isError: true, refetch };
    render(<weldcallHistoryWidget.HomeRender settings={settings} />);
    expect(screen.queryByText(en.weldsuiteHome.runtime.empty.calls)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
