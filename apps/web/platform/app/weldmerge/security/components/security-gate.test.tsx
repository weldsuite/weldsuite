import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { SecurityGate } from './security-gate';

const state = vi.hoisted(() => ({ flag: true as boolean | undefined, canRead: true }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/components/route-pending-skeleton', () => ({ MatchedScreenSkeleton: () => <div data-testid="screen-skeleton" /> }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.canRead }));
vi.mock('@/hooks/queries/use-feature-flags-queries', () => ({ useFeatureFlagStatus: () => state.flag }));

const ts = en.weldmerge.security;

beforeEach(() => {
  state.flag = true;
  state.canRead = true;
});

const renderGate = () =>
  render(
    <SecurityGate>
      <p>inside</p>
    </SecurityGate>,
  );

describe('SecurityGate', () => {
  it('shows its children when the flag is on and the member can read', () => {
    renderGate();
    expect(screen.getByText('inside')).toBeTruthy();
  });

  it('shows no children while the flags load', () => {
    state.flag = undefined;
    renderGate();
    expect(screen.queryByText('inside')).toBeNull();
    expect(screen.queryByText(ts.settings.flagOff)).toBeNull();
    expect(screen.getByTestId('screen-skeleton')).toBeTruthy();
  });

  it('says the feature is off when the flag is off', () => {
    state.flag = false;
    renderGate();
    expect(screen.queryByText('inside')).toBeNull();
    expect(screen.getByText(ts.settings.flagOff)).toBeTruthy();
  });

  it('says access is missing without merge_security:read', () => {
    state.canRead = false;
    renderGate();
    expect(screen.queryByText('inside')).toBeNull();
    expect(screen.getByText(ts.noAccess)).toBeTruthy();
  });
});
