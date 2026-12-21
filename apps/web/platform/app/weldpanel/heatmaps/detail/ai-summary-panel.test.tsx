import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { PanelHeatmapSpec } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { HeatmapAiSummary } from './ai-summary-panel';

const state = vi.hoisted(() => ({
  summarise: { mutate: vi.fn(), reset: vi.fn(), isPending: false, data: undefined as unknown, error: null as unknown },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/hooks/queries/use-weldpanel-queries', () => ({ useSummariseWeldPanelSet: () => state.summarise }));

const th = en.weldpanel.observe.heatmaps;
const ts = en.weldpanel.observe.recordings.summariseSet;
const spec: PanelHeatmapSpec = {
  kind: 'heatmap',
  projectId: 'wpp_1',
  dateRange: { preset: '30d' },
  timezone: 'Europe/Amsterdam',
  type: 'click',
  deviceClass: 'desktop',
  pageGroupId: 'wphp_1',
};

function renderPanel(aiEnabled = true) {
  return render(<HeatmapAiSummary spec={spec} urlPattern="/products/*" aiEnabled={aiEnabled} />);
}

describe('HeatmapAiSummary', () => {
  beforeEach(() => {
    state.summarise = { mutate: vi.fn(), reset: vi.fn(), isPending: false, data: undefined, error: null };
  });
  afterEach(cleanup);

  it('asks the question in one line, with the action, and summarizes these pages on a click', async () => {
    renderPanel();
    expect(screen.getByRole('heading', { name: th.ai.title })).toBeTruthy();
    expect(screen.getByText(th.ai.lead)).toBeTruthy();
    expect(screen.queryByText(th.ai.description)).toBeNull();
    // The status line is there for the running message, empty and hidden until then.
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.getByRole('status').className).toBe('sr-only');

    await userEvent.click(screen.getByRole('button', { name: th.ai.run }));
    expect(state.summarise.mutate).toHaveBeenCalledWith({
      projectId: 'wpp_1',
      source: {
        type: 'sessions',
        spec: expect.objectContaining({ pagesVisited: ['/products/'], devices: ['desktop'], hasRecording: true, limit: 20 }),
      },
      limit: 20,
    });
  });

  it('says the visits are being read while it runs, in the status line', () => {
    state.summarise.isPending = true;
    renderPanel();
    expect(screen.getByRole('status').textContent).toBe(th.ai.running);
    expect((screen.getByRole('button', { name: th.ai.run }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers no action when AI is off for the project', () => {
    renderPanel(false);
    expect(screen.getByText(ts.aiDisabled)).toBeTruthy();
    expect(screen.queryByRole('button', { name: th.ai.run })).toBeNull();
  });

  it('shows the themes once summarized, each with a recording to watch', () => {
    state.summarise.data = {
      summary: {
        overview: 'Most visitors compare plans.',
        sessionsRead: 12,
        themes: [{ title: 'Plan comparison', description: 'They open each plan in turn.', sessionCount: 7, sessionIds: ['ses_1'] }],
      },
      cached: false,
      creditsCharged: 3,
    };
    renderPanel();
    expect(screen.getByTestId('heatmap-ai-summary')).toBeTruthy();
    expect(screen.getByText('Plan comparison')).toBeTruthy();
    expect(screen.getByRole('link', { name: ts.watch }).getAttribute('href')).toBe('/weldpanel/recordings/ses_1?project=wpp_1');
    expect(screen.queryByRole('button', { name: th.ai.run })).toBeNull();
  });
});
