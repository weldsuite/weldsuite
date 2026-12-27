import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import { makePerson } from '@/app/weldpanel/observe-fixtures';
import type { PanelCrmPersonUsageProfileDto } from '@weldsuite/app-api-client/schemas/weldpanel-crm-links';
import { PersonUsageTab } from './person-usage-tab';
import { timelineVisits } from './visits';

const state = vi.hoisted(() => ({ query: { data: undefined as unknown, isError: false, refetch: vi.fn() } }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/queries/use-weldpanel-crm-links-queries', () => ({ useWeldPanelCrmPersonUsage: () => state.query }));

const tu = en.crm.personUsage;

function profile(overrides: Partial<PanelCrmPersonUsageProfileDto> = {}): PanelCrmPersonUsageProfileDto {
  return {
    projectId: 'wpp_1',
    projectName: 'App',
    source: 'email',
    person: makePerson({ name: 'Ada Lovelace' }),
    from: '2026-05-30',
    to: '2026-11-27',
    days: [{ day: '2026-11-26', events: 1204 }],
    eventCount: 1310,
    sessionCount: 42,
    topPages: [{ path: '/pricing', count: 31 }],
    topEvents: [{ name: 'Invoice sent', count: 12 }],
    visits: [
      { sessionId: 'ses_1', startedAt: '2026-11-26T10:00:00.000Z', durationSeconds: 330, pageviews: 3, entryPage: '/', hasRecording: true },
      { sessionId: 'ses_2', startedAt: '2026-11-20T10:00:00.000Z', durationSeconds: 20, pageviews: 1, entryPage: '/pricing', hasRecording: false },
    ],
    ...overrides,
  };
}

describe('PersonUsageTab', () => {
  beforeEach(() => {
    state.query = { data: { people: [profile()] }, isError: false, refetch: vi.fn() };
  });

  it('shows a square per day, the totals, top pages and events, and the visits', () => {
    render(<PersonUsageTab personId="per_1" />);
    expect(screen.getByRole('table', { name: tu.eventsPerDay })).toBeTruthy();
    expect(screen.getByText('1,204')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Ada Lovelace' })).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('1,310')).toBeTruthy();
    expect(screen.getByText('/pricing')).toBeTruthy();
    expect(screen.getByText('Invoice sent')).toBeTruthy();
    expect(screen.getByText(/3 pages · 5m 30s/)).toBeTruthy();
    expect(screen.getByText(/1 page · 20s/)).toBeTruthy();
    // Only the recorded visit can be watched.
    expect(screen.getAllByRole('link', { name: tu.watchRecording }).map((link) => link.getAttribute('href'))).toEqual([
      '/weldpanel/recordings/ses_1?project=wpp_1',
    ]);
  });

  it('names the project when the users come from more than one', () => {
    state.query = { data: { people: [profile(), profile({ projectId: 'wpp_2', projectName: 'Docs' })] }, isError: false, refetch: vi.fn() };
    render(<PersonUsageTab personId="per_1" />);
    expect(screen.getByText(`Docs · ${en.crm.productUsage.source.email}`)).toBeTruthy();
  });

  it('says how a user gets here when the person has none', () => {
    state.query = { data: { people: [] }, isError: false, refetch: vi.fn() };
    render(<PersonUsageTab personId="per_1" />);
    expect(screen.getByText(tu.empty)).toBeTruthy();
    expect(screen.getByText(tu.emptyHint)).toBeTruthy();
  });

  it('offers a retry when it could not load', async () => {
    const refetch = vi.fn();
    state.query = { data: undefined, isError: true, refetch };
    render(<PersonUsageTab personId="per_1" />);
    expect(screen.getByRole('alert').textContent).toContain(tu.loadFailed);
    await userEvent.click(screen.getByRole('button'));
    expect(refetch).toHaveBeenCalled();
  });
});

describe('timelineVisits', () => {
  it('has a line per visit, linking to its recording', () => {
    const visits = timelineVisits({ people: [profile()] }, null);
    expect(visits.map((visit) => [visit.createdAt, visit.recordingHref])).toEqual([
      ['2026-11-26T10:00:00.000Z', '/weldpanel/recordings/ses_1?project=wpp_1'],
      ['2026-11-20T10:00:00.000Z', null],
    ]);
    expect(timelineVisits(undefined, null)).toEqual([]);
  });

  it('leaves out visits from before the oldest activity loaded', () => {
    expect(timelineVisits({ people: [profile()] }, '2026-11-25T00:00:00.000Z')).toHaveLength(1);
  });
});
