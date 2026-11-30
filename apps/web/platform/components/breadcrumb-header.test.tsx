import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { BreadcrumbHeader } from './breadcrumb-header';

vi.mock('@/lib/router', () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@weldsuite/ui/components/sidebar', () => ({ SidebarTrigger: () => null }));
vi.mock('@/contexts/unified-notification-context', () => ({
  useUnifiedNotifications: () => ({ unreadCount: 0 }),
}));
vi.mock('@/hooks/use-calendar-drawer-open', () => ({ useCalendarDrawerOpen: () => [false, vi.fn()] }));
vi.mock('@/hooks/use-notifications-panel-open', () => ({ useNotificationsPanelOpen: () => [false, vi.fn()] }));
vi.mock('@/hooks/use-sidebar-badges', () => ({ useSidebarBadges: () => undefined }));
vi.mock('@/contexts/mobile-nav-context', () => ({ useMobileNavOptional: () => null }));
vi.mock('@/hooks/use-weldagent-drawer-open', () => ({ useWeldAgentDrawerOpen: () => [false, vi.fn()] }));
vi.mock('@/hooks/use-meeting-panel-open', () => ({ useMeetingPanelOpen: () => [false] }));
vi.mock('@/components/layout/command-palette', () => ({ CommandPaletteTrigger: () => null }));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: { sweep: { shared: { notifications: 'Notifications' } } } }),
}));
vi.mock('@/lib/edition', () => ({ isModuleOffered: () => false }));

const segments = [
  { label: 'WeldCRM', href: '/weldcrm' },
  { label: 'Companies', href: '/weldcrm/companies' },
  { label: 'Acme' },
];

const flushFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

describe('BreadcrumbHeader', () => {
  beforeEach(() => {
    document.title = 'WeldSuite';
  });
  afterEach(() => {
    document.body.innerHTML = '';
    document.title = '';
  });

  it('renders the last crumb as the page h1 and keeps earlier crumbs as links', () => {
    render(<BreadcrumbHeader segments={segments} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Acme' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'WeldCRM' })).toHaveAttribute('href', '/weldcrm');
    expect(screen.getByRole('link', { name: 'Companies' })).toHaveAttribute('href', '/weldcrm/companies');
  });

  it('sets the document title from the trail', () => {
    render(<BreadcrumbHeader segments={segments} />);
    expect(document.title).toBe('Acme · Companies · WeldCRM · WeldSuite');
  });

  it('shows a plain crumb when the page already renders an h1', () => {
    const page = document.createElement('main');
    page.innerHTML = '<h1>Page title</h1>';
    document.body.appendChild(page);
    render(<BreadcrumbHeader segments={segments} />);
    expect(screen.queryByRole('heading', { level: 1, name: 'Acme' })).toBeNull();
    expect(screen.getByText('Acme')).toBeInTheDocument();
  });

  it('drops the header h1 when the page adds its own after mount, and brings it back', async () => {
    render(<BreadcrumbHeader segments={segments} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Acme' })).toBeInTheDocument();

    const page = document.createElement('main');
    page.innerHTML = '<h1>Late page title</h1>';
    await act(async () => {
      document.body.appendChild(page);
      await Promise.resolve();
    });
    await flushFrame();
    expect(screen.queryByRole('heading', { level: 1, name: 'Acme' })).toBeNull();

    await act(async () => {
      page.remove();
      await Promise.resolve();
    });
    await flushFrame();
    expect(screen.getByRole('heading', { level: 1, name: 'Acme' })).toBeInTheDocument();
  });

  it('renders without a trail', () => {
    render(<BreadcrumbHeader segments={[]} />);
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });
});
