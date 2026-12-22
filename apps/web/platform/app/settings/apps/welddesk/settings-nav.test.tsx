import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { DeskSettingsNav, DeskSettingsPicker } from './settings-nav';

let pathname = '/settings/apps/welddesk/teams';

const push = vi.fn();

vi.mock('@/lib/router', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});

const td = en.settings.welddesk;

describe('WeldDesk settings column', () => {
  beforeEach(() => {
    pathname = '/settings/apps/welddesk/teams';
  });

  it('lists every WeldDesk settings page under its group', () => {
    render(<DeskSettingsNav />);

    expect(screen.getByRole('navigation', { name: td.title })).toBeTruthy();
    expect(screen.getByRole('heading', { name: td.sections.channels })).toBeTruthy();
    expect(screen.getByRole('link', { name: td.chatWidgetTitle }).getAttribute('href')).toBe('/settings/apps/welddesk/chat-widget');
    expect(screen.getByRole('link', { name: en.helpdesk.assets.settingsTitle }).getAttribute('href')).toBe(
      '/settings/apps/welddesk/asset-register',
    );
  });

  it('marks the page that is open', () => {
    render(<DeskSettingsNav />);

    expect(screen.getByRole('link', { name: en.helpdesk.teamsSettings.title }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: td.emailTitle }).getAttribute('aria-current')).toBeNull();
  });

  it('marks the page while one of its own pages is open', () => {
    pathname = '/settings/apps/welddesk/chat-widget/wgt_1';
    render(<DeskSettingsNav />);

    expect(screen.getByRole('link', { name: td.chatWidgetTitle }).getAttribute('aria-current')).toBe('page');
  });

  it('links every page inside Settings', () => {
    render(<DeskSettingsNav />);

    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('href')).toMatch(/^\/settings\/apps\/welddesk\/[a-z-]+$/);
    }
  });
});

describe('WeldDesk settings picker', () => {
  it('shows the page that is open, for screens without the column', () => {
    pathname = '/settings/apps/welddesk/business-hours';
    render(<DeskSettingsPicker />);

    expect(screen.getByRole('combobox', { name: td.title }).textContent).toBe(td.businessHoursTitle);
  });
});
