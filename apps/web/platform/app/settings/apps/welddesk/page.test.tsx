import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { setRuntimeConfig } from '@/lib/runtime-config';
import HelpdeskSettingsPage from './page';

afterEach(() => setRuntimeConfig(null));

vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// The asset register card loads the custom-object templates; it has its own
// behaviour and isn't one of the settings links this test is about.
vi.mock('./asset-register-card', () => ({ AssetRegisterCard: () => null }));

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});

const td = en.settings.welddesk;

describe('WeldDesk settings page', () => {
  it('groups the settings into channels, AI and tickets', () => {
    render(<HelpdeskSettingsPage />);

    expect(screen.getByRole('heading', { name: td.sections.channels })).toBeTruthy();
    expect(screen.getByRole('heading', { name: td.sections.ai })).toBeTruthy();
    expect(screen.getByRole('heading', { name: td.sections.ticketsRouting })).toBeTruthy();
    expect(screen.getByRole('heading', { name: td.sections.reports })).toBeTruthy();
  });

  it('links each setting to its page inside Settings', () => {
    render(<HelpdeskSettingsPage />);

    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));

    expect(hrefs).toEqual([
      '/settings/apps/welddesk/chat-widget',
      '/settings/apps/welddesk/email',
      '/settings/apps/welddesk/phone',
      '/settings/apps/welddesk/help-center',
      '/settings/apps/welddesk/voice-agents',
      '/settings/apps/welddesk/ticket-types',
      '/settings/apps/welddesk/teams',
      '/settings/apps/welddesk/routing',
      '/settings/apps/welddesk/assignment',
      '/settings/apps/welddesk/sla-policies',
      '/settings/apps/welddesk/business-hours',
      '/settings/apps/welddesk/priority-matrix',
      '/settings/apps/welddesk/service-catalogue',
      '/settings/apps/welddesk/bi-connector',
    ]);
  });

  it('leaves out the help center where the edition hosts none', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'desk'], unavailableFeatures: ['helpcenter-hosting'] });
    render(<HelpdeskSettingsPage />);

    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));

    expect(hrefs).not.toContain('/settings/apps/welddesk/help-center');
    expect(hrefs).toContain('/settings/apps/welddesk/chat-widget');
  });
});
