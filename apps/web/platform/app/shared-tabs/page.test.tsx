import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

const shell = vi.hoisted(() => ({ api: null as unknown }));
vi.mock('@/lib/desktop', () => ({ getDesktop: () => shell.api }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/components/breadcrumb-header', () => ({ BreadcrumbHeader: () => null }));
vi.mock('@/components/layout/module-content', () => ({ ModuleContent: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/app/browser-panel/groups-section', () => ({ GroupDot: () => null, recordPath: () => '/weldcrm/companies' }));

import { encodeSharedTabs } from '@/app/browser-panel/lib';
import SharedTabsPage from './page';

const group = {
  name: 'Acme',
  color: 'green',
  record: null,
  tabs: [{ url: 'https://acme.example/', title: 'Acme' }, { url: 'https://acme.example/login', title: 'Sign in' }],
};

const mount = () =>
  render(
    <I18nProvider initialLanguage="en">
      <SharedTabsPage />
    </I18nProvider>,
  );

describe('shared tabs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shell.api = null;
    window.location.hash = encodeSharedTabs(group)!;
  });

  it('shows each link with its address in a browser', () => {
    mount();
    expect(screen.getByRole('link', { name: /Sign in/ }).getAttribute('href')).toBe('https://acme.example/login');
    expect(screen.queryByRole('button', { name: 'Open all tabs' })).toBeNull();
  });

  it('opens them as a group in the desktop app and says what it left out', async () => {
    const openShared = vi.fn(async () => ({ opened: 1, skipped: 1 }));
    shell.api = { browser: { openShared } };
    mount();
    expect(openShared).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Open all tabs' }));
    expect(openShared).toHaveBeenCalledWith(group);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('1 tab opened'));
    expect(toast.warning).toHaveBeenCalledOnce();
  });

  it('says so when the link is not complete', () => {
    window.location.hash = '#%7B';
    mount();
    expect(screen.getByText('This link is not complete')).toBeTruthy();
  });
});
