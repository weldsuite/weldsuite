/**
 * Who lands where in WeldPass: the password list is the module's landing page
 * (`/weldpass`), the developer-secrets projects live at `/weldpass/projects`,
 * and each sends a member who can only use the other one across.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

let granted: string[] = [];
const navigate = vi.fn();

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => granted.includes(permission), isLoading: false }),
}));

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tanstack/react-router', () => ({
  Navigate: ({ to }: { to: string }) => <div data-testid="navigate">{to}</div>,
  Link: ({ to, search, children }: { to: string; search?: { env?: string }; children?: ReactNode }) => (
    <a href={to} data-to={to} data-env={search?.env}>
      {children}
    </a>
  ),
  useRouter: () => ({}),
  useNavigate: () => navigate,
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
  useWeldPassProjects: () => ({
    data: [
      {
        id: 'wpp_1',
        name: 'API',
        slug: 'api',
        description: null,
        environments: [{ id: 'wpe_1', name: 'production', isProduction: true, secretCount: 3 }],
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ],
    isLoading: false,
    error: null,
  }),
  useCreateWeldPassProject: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteWeldPassProject: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

// Every row is a button that opens it, followed by its cells.
vi.mock('@/components/panel-entity-list', () => ({
  PanelEntityList: <T extends { id: string }>({
    items,
    columns,
    onRowClick,
  }: {
    items: T[];
    columns: { id: string; render: (item: T) => ReactNode }[];
    onRowClick: (item: T) => void;
  }) => (
    <div data-testid="projects-list">
      {items.map((item) => (
        <div key={item.id}>
          <button type="button" onClick={() => onRowClick(item)}>{`open ${item.id}`}</button>
          {columns.map((column) => (
            <span key={column.id}>{column.render(item)}</span>
          ))}
        </div>
      ))}
    </div>
  ),
}));

import WeldPassPasswordsPage from './page';
import WeldPassProjectsRoute from '../page';

afterEach(() => {
  cleanup();
  granted = [];
  navigate.mockClear();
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
  it('shows the projects to a member who can read secrets, each opening under /weldpass/projects', () => {
    granted = ['secrets:read'];
    render(<WeldPassProjectsRoute />);
    expect(screen.getByTestId('projects-list')).toBeTruthy();

    fireEvent.click(screen.getByText('open wpp_1'));
    expect(navigate).toHaveBeenCalledWith({
      to: '/weldpass/projects/$projectId',
      params: { projectId: 'wpp_1' },
    });

    const environment = screen.getByText('production · 3').closest('a');
    expect(environment?.getAttribute('data-to')).toBe('/weldpass/projects/$projectId');
    expect(environment?.getAttribute('data-env')).toBe('wpe_1');
  });

  it('sends a member who can only use the password manager to the passwords', () => {
    granted = ['passwords:use'];
    render(<WeldPassProjectsRoute />);
    expect(screen.getByTestId('navigate').textContent).toBe('/weldpass');
  });
});
