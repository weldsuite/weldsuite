import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { BoardMeta } from './store/board-store';

const state = vi.hoisted(() => ({
  denied: [] as string[],
  boards: [] as unknown[],
  projectBoards: [] as unknown[],
  templates: [] as unknown[],
  create: vi.fn(),
  update: vi.fn(),
  push: vi.fn(),
  navigate: vi.fn(),
  render: vi.fn(),
}));

vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => !state.denied.includes(permission) }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const format = (text: string, values: Record<string, unknown>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
  return { useI18n: () => ({ t: en, language: 'en', format }) };
});
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('@tanstack/react-router', async (original) => ({ ...(await original<object>()), useNavigate: () => state.navigate }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => {} }));
vi.mock('@/hooks/queries/use-projects-queries', () => ({ useProjects: () => ({ data: { data: [{ id: 'prj_1', name: 'Website' }] } }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ boards: { update: state.update, render: state.render } }) }));
vi.mock('./store/use-board-store', () => ({
  boardsQueryKey: ['weldboard'],
  useBoardList: ({ projects, templates }: { projects?: boolean; templates?: boolean } = {}) => ({
    data: projects ? state.projectBoards : templates ? state.templates : state.boards,
    isLoading: false,
    isError: false,
    refetch: () => {},
  }),
  useEveryBoard: () => ({}),
  useBoardMutations: () => ({
    create: { isPending: false, mutateAsync: state.create },
    rename: { mutate: vi.fn() },
    move: { mutate: vi.fn() },
    remove: { mutate: vi.fn() },
  }),
}));

import WeldBoardHome from './page';
import WeldBoardTemplates from './templates-page';

const board = (over: Partial<BoardMeta>): BoardMeta => ({ id: 'brd_1', name: 'Plan', createdAt: 0, updatedAt: 0, canEdit: true, role: 'owner', fileId: 'file_1', folderId: null, ...over });
const show = (page: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{page}</QueryClientProvider>);

async function menuOf(name: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: `Actions for ${name}` }));
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, { denied: [], boards: [board({})], projectBoards: [], templates: [] });
  state.create.mockResolvedValue({ id: 'brd_new' });
  state.update.mockResolvedValue({});
});

describe('WeldBoard home', () => {
  it('starts a blank board, or one of a template with its contents', async () => {
    show(<WeldBoardHome />);
    expect(screen.queryByText('Start a new board')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Blank board/ }));
    expect(state.create).toHaveBeenLastCalledWith({ name: 'Untitled board', folderId: undefined });
    await waitFor(() => expect(state.push).toHaveBeenCalledWith('/weldboard/brd_new'));

    fireEvent.click(screen.getByRole('button', { name: 'Retrospective' }));
    const made = state.create.mock.lastCall![0];
    expect(made.name).toBe('Retrospective');
    expect(JSON.stringify(made.snapshot)).toContain('What went well');
  });

  it('offers a board everything, and has a filter', async () => {
    show(<WeldBoardHome />);
    expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy();
    expect(await menuOf('Plan')).toEqual(['Rename', 'Move to folder', 'Make a copy', 'Save as template', 'Delete']);
  });

  it('only opens the boards of a project, in the project', () => {
    state.projectBoards = [board({ id: 'brd_2', name: 'Sprint', projectId: 'prj_1' })];
    show(<WeldBoardHome />);
    expect(screen.getByText('Website')).toBeTruthy();
    expect(screen.getByText('Project whiteboards')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Actions for Sprint' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sprint' }));
    expect(state.navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { projectId: 'prj_1', whiteboardId: 'brd_2' } }));
  });

  it('can only delete an old whiteboard nobody opened yet', async () => {
    state.boards = [board({ name: 'Old', legacy: true, fileId: null })];
    show(<WeldBoardHome />);
    expect(await menuOf('Old')).toEqual(['Delete']);
  });

  it('shows no start strip to someone who may not make boards', () => {
    state.denied = ['boards:create'];
    show(<WeldBoardHome />);
    expect(screen.queryByRole('button', { name: /Blank board/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New board' })).toBeNull();
  });

  it('asks for a category before it makes a board a template', async () => {
    const user = userEvent.setup();
    show(<WeldBoardHome />);
    await user.click(screen.getByRole('button', { name: 'Actions for Plan' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Save as template' }));
    expect(state.update).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: /^Save/ }));
    expect(state.update).toHaveBeenCalledWith('brd_1', { template: { category: 'other' } });
  });
});

describe('WeldBoard templates', () => {
  it('has WeldBoard’s own without a heading while the team saved none', () => {
    show(<WeldBoardTemplates />);
    expect(screen.getByRole('button', { name: 'Mind map' })).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(state.render).not.toHaveBeenCalled();
  });

  it('puts the team’s first, with a picture of each, and starts a copy of one', async () => {
    state.templates = [board({ id: 'brd_tpl', name: 'Kick-off', templateCategory: 'meetings' })];
    state.render.mockResolvedValue({ data: { svg: '<svg/>' } });
    show(<WeldBoardTemplates />);
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Your team’s templates', 'WeldBoard templates']);
    const card = screen.getByRole('button', { name: 'Kick-off' });
    await waitFor(() => expect(card.querySelector('img')?.getAttribute('src')).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E'));
    fireEvent.click(card);
    expect(state.create).toHaveBeenCalledWith({ name: 'Kick-off', folderId: undefined, fromBoardId: 'brd_tpl' });
  });
});
