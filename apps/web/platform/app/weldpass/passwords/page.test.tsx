/**
 * Who lands where in WeldPass: the password list is the module's landing page
 * (`/weldpass`), the developer-secrets projects live at `/weldpass/projects`,
 * and each sends a member who can only use the other one across.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

let granted: string[] = [];

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => granted.includes(permission), isLoading: false }),
}));

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tanstack/react-router', () => ({
  Navigate: ({ to }: { to: string }) => <div data-testid="navigate">{to}</div>,
  Link: () => null,
  useNavigate: () => vi.fn(),
}));

vi.mock('./components/passwords-list', () => ({
  PasswordsList: () => <div data-testid="passwords-list" />,
}));

vi.mock('@/components/access-denied-empty-state', () => ({
  AccessDeniedEmptyState: ({ permission }: { permission: string }) => (
    <div data-testid="access-denied">{permission}</div>
  ),
}));

vi.mock('../components/page-kit', () => ({
  emptyIcon: () => null,
  usePassBreadcrumbs: () => undefined,
}));

vi.mock('@/hooks/queries/use-weldpass-queries', () => ({
  useWeldPassProjects: () => ({ data: [], isLoading: false, error: null }),
  useCreateWeldPassProject: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('@/components/panel-entity-list', () => ({
  PanelEntityList: () => <div data-testid="projects-list" />,
}));

import WeldPassPasswordsPage from './page';
import WeldPassProjectsRoute from '../projects/page';

afterEach(() => {
  cleanup();
  granted = [];
});

describe('WeldPass landing page (/weldpass)', () => {
  it('shows the password list to a member who can use the password manager', () => {
    granted = ['passwords:use', 'secrets:read'];
    render(<WeldPassPasswordsPage />);
    expect(screen.getByTestId('passwords-list')).toBeTruthy();
    expect(screen.queryByTestId('navigate')).toBeNull();
  });

  it('sends a member who can only read secrets to the projects', () => {
    granted = ['secrets:read'];
    render(<WeldPassPasswordsPage />);
    expect(screen.getByTestId('navigate').textContent).toBe('/weldpass/projects');
  });

  it('shows access denied to a member with neither', () => {
    render(<WeldPassPasswordsPage />);
    expect(screen.getByTestId('access-denied').textContent).toBe('passwords:use');
    expect(screen.queryByTestId('navigate')).toBeNull();
  });
});

describe('WeldPass projects (/weldpass/projects)', () => {
  it('shows the projects to a member who can read secrets', () => {
    granted = ['secrets:read'];
    render(<WeldPassProjectsRoute />);
    expect(screen.getByTestId('projects-list')).toBeTruthy();
  });

  it('sends a member who can only use the password manager to the passwords', () => {
    granted = ['passwords:use'];
    render(<WeldPassProjectsRoute />);
    expect(screen.getByTestId('navigate').textContent).toBe('/weldpass');
  });
});
