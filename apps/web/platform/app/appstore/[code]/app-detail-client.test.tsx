import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps, ReactNode } from 'react';
import type { AvailableApp } from '@/hooks/queries/use-settings-queries';

const m = vi.hoisted(() => ({
  install: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useBetaAppCodes: () => ({ data: new Set<string>() }),
  useInstallApp: () => ({ mutateAsync: m.install }),
  useUninstallApp: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/components/partner/use-app-licence', () => ({ useAppLicence: () => ({ isBlocked: () => false }) }));
vi.mock('../use-app-access-gate', () => ({ useAppAccessGate: () => ({ status: 'approved', view: undefined, needsAccess: false }) }));
vi.mock('../app-access-controls', () => ({ AppAccessControls: () => null }));
vi.mock('../plan-lock', () => ({ isOutsidePlan: () => false, PlanLockNotice: () => null }));
vi.mock('./app-gallery', () => ({ AppGallery: () => null }));

import { getTranslations } from '@/lib/i18n';
import { AppDetailClient } from './app-detail-client';

const t = getTranslations('navigation').appstore;
const app = { code: 'weldmail', name: 'WeldMail', category: 'Communication', description: 'Mail', isInstalled: false } as AvailableApp;
const content: ComponentProps<typeof AppDetailClient>['content'] = {
  overview: 'All your mail in one place.',
  features: ['Shared inboxes'],
  howItWorks: [
    { title: 'Connect a mailbox.', description: 'Sign in with your provider.' },
    { title: 'Invite your team', description: 'Share the inbox.' },
  ],
  version: '2.1',
  releasedAt: null,
};

/** The header has the button, and the sidebar has it again for narrow screens: either will do. */
const button = (name: string) => screen.getAllByRole('button', { name })[0];

beforeEach(() => vi.clearAllMocks());

describe('AppDetailClient', () => {
  it('writes the version out and lists the steps in order', () => {
    render(<AppDetailClient app={app} canManage content={content} />);
    expect(screen.getByText(t.versionLabel.replace('{version}', '2.1'))).toBeInTheDocument();
    const steps = screen.getAllByRole('listitem').filter((item) => item.closest('ol'));
    expect(steps.map((step) => step.textContent)).toEqual([
      'Connect a mailboxSign in with your provider.',
      'Invite your teamShare the inbox.',
    ]);
  });

  it('installs the app and says so', async () => {
    m.install.mockResolvedValue({ assignFailed: false });
    render(<AppDetailClient app={app} canManage content={content} />);
    await userEvent.setup().click(button(t.install));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(t.installSuccess.replace('{name}', 'WeldMail')));
    expect(m.toast.warning).not.toHaveBeenCalled();
    await waitFor(() => expect(button(t.uninstall)).toBeInTheDocument());
  });

  it('counts as installed when only giving it to everyone failed, with a warning', async () => {
    m.install.mockResolvedValue({ assignFailed: true });
    render(<AppDetailClient app={app} canManage content={content} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox'));
    await user.click(button(t.install));
    await waitFor(() => expect(m.toast.warning).toHaveBeenCalledWith(t.assignFailed.replace('{name}', 'WeldMail')));
    expect(m.install).toHaveBeenCalledWith({ appCode: 'weldmail', assignToAllMembers: true });
    expect(m.toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(button(t.uninstall)).toBeInTheDocument());
  });

  it('stays uninstalled and says why when the install fails', async () => {
    m.install.mockRejectedValue(new Error('No seats left'));
    render(<AppDetailClient app={app} canManage content={content} />);
    await userEvent.setup().click(button(t.install));
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('No seats left'));
    expect(button(t.install)).toBeInTheDocument();
  });
});
