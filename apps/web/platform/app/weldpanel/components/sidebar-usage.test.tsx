import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import { makeUsage } from '../observe-fixtures';
import { WeldPanelSidebarUsage } from './sidebar-usage';

const state = vi.hoisted(() => ({
  perms: new Set<string>(['panel_projects:manage']),
  features: new Set<string>(['panel-analytics']),
  usage: { data: undefined as unknown },
  enabledArgs: [] as boolean[],
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => state.perms.has(key) }));
vi.mock('@/lib/edition', () => ({ isFeatureAvailable: (feature: string) => state.features.has(feature) }));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/queries/use-weldpanel-queries', () => ({
  useWeldPanelUsage: (enabled: boolean) => {
    state.enabledArgs.push(enabled);
    return state.usage;
  },
}));

const tc = en.weldpanel.observe.usageCard;
const meter = (used: number, allowance: number, creditsCharged = 0) => ({ used, allowance, blocksCharged: 0, creditsCharged });

describe('WeldPanelSidebarUsage', () => {
  beforeEach(() => {
    state.perms = new Set(['panel_projects:manage']);
    state.features = new Set(['panel-analytics']);
    state.usage = { data: makeUsage() };
    state.enabledArgs = [];
  });

  it('is not there while usage is comfortable', () => {
    render(<WeldPanelSidebarUsage />);
    expect(screen.queryByTestId('weldpanel-usage')).toBeNull();
  });

  it('is only for people who manage WeldPanel, and does not ask for usage otherwise', () => {
    state.perms = new Set();
    state.usage = { data: makeUsage({ events: meter(850_000, 1_000_000) }) };
    render(<WeldPanelSidebarUsage />);
    expect(screen.queryByTestId('weldpanel-usage')).toBeNull();
    expect(state.enabledArgs.every((enabled) => !enabled)).toBe(true);
  });

  it('is not there on an install without analytics', () => {
    state.features = new Set();
    state.usage = { data: makeUsage({ events: meter(850_000, 1_000_000) }) };
    render(<WeldPanelSidebarUsage />);
    expect(screen.queryByTestId('weldpanel-usage')).toBeNull();
  });

  it('shows the meter from 80%, with big numbers short, the usage page and both actions', () => {
    state.usage = { data: makeUsage({ events: meter(850_000, 1_000_000) }) };
    render(<WeldPanelSidebarUsage />);
    expect(screen.getByRole('link', { name: tc.events }).getAttribute('href')).toBe('/settings/apps/weldpanel?tab=usage');
    expect(screen.getByText('85%')).toBeTruthy();
    expect(screen.getByText('850K of 1M this month')).toBeTruthy();
    expect(screen.getByRole('meter', { name: tc.events }).getAttribute('aria-valuetext')).toBe('850K of 1M this month');
    expect(screen.getByRole('link', { name: tc.topUp }).getAttribute('href')).toBe('/settings/billing');
    expect(screen.getByRole('link', { name: tc.upgrade }).getAttribute('href')).toBe('/settings/plans');
    expect(screen.queryByRole('link', { name: tc.recordings })).toBeNull();
  });

  it('says how far over and what it has cost once past the allowance', () => {
    state.usage = { data: makeUsage({ recordings: meter(6380, 5000, 40) }) };
    const { unmount } = render(<WeldPanelSidebarUsage />);
    expect(screen.getByText('128%')).toBeTruthy();
    expect(screen.getByText('1,380 over · 40 credits charged')).toBeTruthy();
    unmount();
    state.usage = { data: makeUsage({ recordings: meter(6380, 5000) }) };
    render(<WeldPanelSidebarUsage />);
    expect(screen.getByText('1,380 over the allowance')).toBeTruthy();
  });

  it('shows both meters when both are high', () => {
    state.usage = { data: makeUsage({ events: meter(900_000, 1_000_000), recordings: meter(4500, 5000) }) };
    render(<WeldPanelSidebarUsage />);
    expect(screen.getAllByRole('meter')).toHaveLength(2);
    expect(screen.getByText('4,500 of 5,000 this month')).toBeTruthy();
  });

  it('says so while events are dropped or recording is paused', () => {
    state.usage = { data: makeUsage({ quota: 'events_blocked', events: meter(1_200_000, 1_000_000) }) };
    const { unmount } = render(<WeldPanelSidebarUsage />);
    expect(screen.getByText(tc.eventsBlocked)).toBeTruthy();
    expect(screen.getByRole('meter', { name: tc.events })).toBeTruthy();
    unmount();
    state.usage = { data: makeUsage({ quota: 'replay_blocked', recordings: meter(5200, 5000) }) };
    render(<WeldPanelSidebarUsage />);
    expect(screen.getByText(tc.replayBlocked)).toBeTruthy();
    expect(screen.getByRole('meter', { name: tc.recordings })).toBeTruthy();
  });
});
