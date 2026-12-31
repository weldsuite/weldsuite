import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { getTranslations } from '@/lib/i18n';
import WeldCalendarSettingsPage from './page';

const env = vi.hoisted(() => ({ isPersonal: false, unavailable: [] as string[] }));
vi.mock('@/hooks/use-personal-workspace', () => ({
  usePersonalWorkspace: () => ({ isPersonal: env.isPersonal, hasMembers: true, hasAi: true }),
}));
vi.mock('@/lib/edition', () => ({ isFeatureAvailable: (feature: string) => !env.unavailable.includes(feature) }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/app/settings/apps/task-scheduling-switch', () => ({ TaskSchedulingSwitch: () => <div>task scheduling</div> }));
vi.mock('@/components/outside-eu/outside-eu-notice', () => ({ OutsideEuNotice: () => null }));

const ts = getTranslations('settings');

beforeEach(() => {
  Object.assign(env, { isPersonal: false, unavailable: [] });
});

describe('WeldCalendarSettingsPage', () => {
  it('schedules tasks for a company, which connects Google Calendar under Integrations', () => {
    render(<WeldCalendarSettingsPage />);
    expect(screen.getByText('task scheduling')).toBeInTheDocument();
    expect(screen.getByText(ts.weldcalendar.description)).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('connects Google Calendar and Outlook from here for private people', () => {
    env.isPersonal = true;
    render(<WeldCalendarSettingsPage />);
    expect(screen.queryByText('task scheduling')).toBeNull();
    expect(screen.getByText(ts.weldcalendar.personalDescription)).toBeInTheDocument();
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/settings/integrations/google-calendar',
      '/settings/integrations/outlook-calendar',
    ]);
  });

  it('leaves out a calendar whose sync is missing', () => {
    Object.assign(env, { isPersonal: true, unavailable: ['google-calendar-sync', 'microsoft-calendar-sync'] });
    render(<WeldCalendarSettingsPage />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
