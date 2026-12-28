import { render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ preferences: undefined as { timeFormat: string } | undefined }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useUserPreferences: () => ({ data: settings.preferences }),
  useWorkspaceSettings: () => ({ data: undefined }),
}));
vi.mock('@/hooks/use-theme', () => ({ useTheme: () => ({ theme: 'light', setTheme: vi.fn() }) }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ language: 'en', setLanguage: vi.fn() }) }));

import { setClockPreference, useUses24HourClock } from '@/lib/i18n/clock';
import { PreferencesSync } from './preferences-sync';

afterEach(() => setClockPreference('12h'));

function Clock() {
  return <p>{useUses24HourClock() ? '17:31' : '5:31 PM'}</p>;
}

it('moves the times on screen to the clock chosen in Settings, and back', () => {
  const app = () => (
    <>
      <PreferencesSync />
      <Clock />
    </>
  );
  const { container, rerender } = render(app());
  expect(container).toHaveTextContent('5:31 PM');

  settings.preferences = { timeFormat: '24h' };
  rerender(app());
  expect(container).toHaveTextContent('17:31');

  settings.preferences = { timeFormat: '12h' };
  rerender(app());
  expect(container).toHaveTextContent('5:31 PM');
});
