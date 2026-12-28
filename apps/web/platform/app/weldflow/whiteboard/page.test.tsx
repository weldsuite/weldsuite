import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const push = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({ boards: [] as Record<string, unknown>[], projects: [] as { id: string; name: string }[] }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/weldflow/whiteboard' }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/app/weldboard/store/use-board-store', () => ({ useBoardList: () => ({ data: state.boards }) }));
vi.mock('@/hooks/queries/use-projects-queries', () => ({ useProjects: () => ({ data: { data: state.projects } }) }));

import WhiteboardPage from './page';

function show() {
  render(<I18nProvider initialLanguage="en"><WhiteboardPage /></I18nProvider>);
}

beforeEach(() => {
  push.mockReset();
  state.boards = [{ id: 'brd_1', name: 'Journey', projectId: 'prj_1', updatedAt: '2026-12-01T09:00:00Z' }];
  state.projects = [{ id: 'prj_1', name: 'Website Relaunch' }];
});

describe('WhiteboardPage, a new whiteboard', () => {
  it('asks for the project and continues there', () => {
    show();
    fireEvent.keyDown(screen.getByRole('button', { name: /^new whiteboard$/i }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Website Relaunch' }));
    expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/weldflow\/project\/prj_1\/whiteboard\?/));
  });

  it('is offered on the empty list too', () => {
    state.boards = [];
    show();
    expect(screen.getByRole('button', { name: /^new whiteboard$/i })).toBeInTheDocument();
  });

  it('is not offered without a project to put it in', () => {
    state.projects = [];
    show();
    expect(screen.getByText('Journey')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^new whiteboard$/i })).toBeNull();
  });
});
