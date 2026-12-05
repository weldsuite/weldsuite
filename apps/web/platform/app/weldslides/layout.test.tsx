import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const env = vi.hoisted(() => ({
  access: { isInstalled: true, isLoading: false },
  canRead: true,
  pathname: '/weldslides',
}));

vi.mock('@/hooks/use-app-access', () => ({ useAppAccess: () => env.access }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.canRead }));
vi.mock('@/lib/router', () => ({ usePathname: () => env.pathname }));
vi.mock('@/contexts/breadcrumb-context', () => ({
  BreadcrumbProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/layout/app-header', () => ({ AppHeader: () => <header>header</header> }));
vi.mock('@/components/layout/module-content', () => ({
  ModuleContent: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

import WeldSlidesLayout from './layout';

function renderLayout() {
  return render(
    <I18nProvider initialLanguage="en">
      <WeldSlidesLayout>
        <p>page</p>
      </WeldSlidesLayout>
    </I18nProvider>,
  );
}

beforeEach(() => {
  env.access = { isInstalled: true, isLoading: false };
  env.canRead = true;
  env.pathname = '/weldslides';
});

describe('WeldSlides layout', () => {
  it('renders a page under the module header', () => {
    env.pathname = '/w/acme/weldslides/prs_1';
    renderLayout();
    expect(screen.getByText('page')).toBeTruthy();
    expect(screen.getByText('header')).toBeTruthy();
  });

  it.each(['/w/acme/weldslides/prs_1/present', '/w/acme/weldslides/prs_1/presenter'])('renders %s without the header', (pathname) => {
    env.pathname = pathname;
    renderLayout();
    expect(screen.getByText('page')).toBeTruthy();
    expect(screen.queryByText('header')).toBeNull();
    expect(screen.queryByRole('main')).toBeNull();
  });

  it('still gates the slideshow on the read permission', () => {
    env.pathname = '/w/acme/weldslides/prs_1/present';
    env.canRead = false;
    renderLayout();
    expect(screen.queryByText('page')).toBeNull();
  });

  it('still gates the slideshow on the app being installed', () => {
    env.pathname = '/w/acme/weldslides/prs_1/present';
    env.access = { isInstalled: false, isLoading: false };
    renderLayout();
    expect(screen.queryByText('page')).toBeNull();
  });
});
