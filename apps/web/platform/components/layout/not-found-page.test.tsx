import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useMobileNavOptional } from '@/contexts/mobile-nav-context';
import { Route } from '@/src/routes/$';

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: { common: { notFound: { title: 'Page not found', goHome: 'Go home' } } } }),
}));
vi.mock('@/contexts/mobile-nav-context', () => ({ useMobileNavOptional: vi.fn() }));
// The real one throws without the shell's sidebar.
vi.mock('@/components/breadcrumb-header', () => ({ BreadcrumbHeader: () => <header>Top bar</header> }));
vi.mock('./module-content', () => ({
  ModuleContent: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/app/skeletons', () => ({ NotFoundSkeleton: () => null }));

const NotFound = Route.options.component as React.ComponentType;

describe('the 404 page', () => {
  afterEach(() => vi.clearAllMocks());

  it('has the top bar inside the app shell', () => {
    vi.mocked(useMobileNavOptional).mockReturnValue({} as ReturnType<typeof useMobileNavOptional>);
    render(<NotFound />);
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy();
  });

  it('leaves the top bar out where there is no shell, such as /auth/unknown', () => {
    vi.mocked(useMobileNavOptional).mockReturnValue(null);
    render(<NotFound />);
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.getByRole('link', { name: 'Go home' })).toBeTruthy();
  });
});
