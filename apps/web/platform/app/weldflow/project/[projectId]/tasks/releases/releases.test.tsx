import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import type { ProjectReleaseDetail } from '@weldsuite/app-api-client/schemas/flow-agile';
import { deliveryFor, makeRelease, renderApp } from '../backlog/_components/backlog-test-fixtures';
import ReleasesPage from './page';
import ReleasePage from './[releaseId]/page';

const m = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  openPanel: vi.fn(),
  canWrite: true,
  delivery: null as unknown,
  releases: null as unknown,
  release: null as unknown,
  refetch: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateMutate: vi.fn(),
  remove: vi.fn(),
  putOut: vi.fn(),
  reopen: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('sonner', () => ({ toast: { error: m.toastError, success: m.toastSuccess } }));
vi.mock('@/lib/router', () => ({
  useParams: () => ({ projectId: 'p1', releaseId: 'r1' }),
  useRouter: () => ({ replace: m.replace, push: m.push }),
  usePathname: () => '/weldflow/project/p1/tasks/releases',
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({
  useProjectPermissions: () => ({ canWrite: m.canWrite }),
}));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: m.openPanel }) }));
vi.mock('@/hooks/queries/use-flow-agile-queries', () => ({
  useProjectDelivery: () => m.delivery,
  useProjectReleases: () => m.releases,
  useProjectRelease: () => m.release,
  useCreateRelease: () => ({ mutateAsync: m.create, isPending: false }),
  useUpdateRelease: () => ({ mutateAsync: m.update, mutate: m.updateMutate, isPending: false }),
  useDeleteRelease: () => ({ mutateAsync: m.remove, isPending: false }),
  usePutOutRelease: () => ({ mutate: m.putOut, isPending: false }),
  useReopenRelease: () => ({ mutate: m.reopen, isPending: false }),
}));

const query = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isLoading: false, isError: false, error: null, refetch: m.refetch, ...over });

const detail = (over: Partial<ProjectReleaseDetail> = {}): ProjectReleaseDetail => ({
  ...makeRelease({ id: 'r1', name: '2.4', targetDate: '2099-01-15', progress: { items: 2, done: 1, points: 8, pointsDone: 6 } }),
  items: [
    {
      id: 'a',
      number: 12,
      title: 'Export rows',
      type: 'story',
      status: 'done',
      storyPoints: 6,
      pullRequests: [{ id: 'mpr1', number: 77, title: 'Export (TASK-12)', url: 'https://git.test/pull/77', repository: 'acme/app', mergedAt: null }],
    },
    { id: 'b', number: 13, title: 'Crash on save', type: 'bug', status: 'todo', storyPoints: 2, pullRequests: [] },
  ],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.canWrite = true;
  m.delivery = deliveryFor('scrum');
  m.releases = query([
    makeRelease({ id: 'r0', name: '2.3', status: 'released', releasedAt: '2026-11-02T10:00:00.000Z' }),
    makeRelease({ id: 'r2', name: '2.5' }),
    makeRelease({ id: 'r1', name: '2.4', targetDate: '2020-01-15', progress: { items: 4, done: 1, points: 0, pointsDone: 0 } }),
  ]);
  m.release = query(detail());
});

describe('ReleasesPage', () => {
  it('lists the planned releases by date, then the released ones', async () => {
    renderApp(<ReleasesPage />);
    const rows = screen.getAllByRole('button', { name: /^Open 2/ }).map((row) => row.getAttribute('aria-label'));
    expect(rows).toEqual(['Open 2.4', 'Open 2.5', 'Open 2.3']);
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByText('1 of 4 done')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: '25% done' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open 2.4' }));
    expect(m.push).toHaveBeenCalledWith('/weldflow/project/p1/tasks/releases/r1');
  });

  it('plans a release', async () => {
    const user = userEvent.setup();
    m.create.mockResolvedValue({});
    renderApp(<ReleasesPage />);
    await user.click(screen.getAllByRole('button', { name: 'New release' })[0]!);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Create release' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Name'), ' 3.0 ');
    await user.click(within(dialog).getByRole('button', { name: 'Create release' }));
    expect(m.create).toHaveBeenCalledWith({ name: '3.0', targetDate: null, description: null });
    expect(m.toastSuccess).toHaveBeenCalledWith('Release created');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the form open and says why when the name is taken', async () => {
    const user = userEvent.setup();
    m.update.mockRejectedValue(new ApiError('This project already has a release with this name', 409));
    renderApp(<ReleasesPage />);
    await user.click(screen.getByRole('button', { name: 'Actions for 2.4' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    expect(m.update).toHaveBeenCalledWith({ id: 'r1', input: { name: '2.4', targetDate: '2020-01-15', description: null } });
    expect(m.toastError).toHaveBeenCalledWith('This project already has a release with this name');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('asks before it deletes a release', async () => {
    const user = userEvent.setup();
    m.remove.mockResolvedValue(undefined);
    renderApp(<ReleasesPage />);
    await user.click(screen.getByRole('button', { name: 'Actions for 2.5' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(m.remove).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(m.remove).toHaveBeenCalledWith('r2');
  });

  it('has nothing to change for a reader, and an empty state', () => {
    m.canWrite = false;
    const first = renderApp(<ReleasesPage />);
    expect(screen.queryByRole('button', { name: 'New release' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for 2.4' })).toBeNull();
    first.unmount();
    m.releases = query([]);
    renderApp(<ReleasesPage />);
    expect(screen.getByText('No releases yet')).toBeInTheDocument();
  });

  it('retries a failed load, and sends a task list to the list', async () => {
    m.releases = query(undefined, { isError: true });
    const first = renderApp(<ReleasesPage />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(m.refetch).toHaveBeenCalled();
    first.unmount();
    m.delivery = deliveryFor('tasklist');
    renderApp(<ReleasesPage />);
    expect(m.replace).toHaveBeenCalledWith('/weldflow/project/p1/tasks');
  });
});

describe('ReleasePage', () => {
  it('shows the progress and the items with their pull requests', async () => {
    renderApp(<ReleasePage />);
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByText('6 of 8 points done')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pull request 77: Export (TASK-12)' })).toHaveAttribute('href', 'https://git.test/pull/77');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Crash on save' }));
    expect(m.openPanel).toHaveBeenCalledWith({ type: 'task', id: 'b' });
  });

  it('never links a pull request to anything but https', () => {
    const release = detail();
    release.items[0]!.pullRequests[0]!.url = 'javascript:alert(1)';
    m.release = query(release);
    renderApp(<ReleasePage />);
    expect(screen.queryByRole('link', { name: /Pull request 77/ })).toBeNull();
    expect(screen.getByText('acme/app #77')).toBeInTheDocument();
  });

  it('releases it with drafted notes, and moves the unfinished item to the next release', async () => {
    const user = userEvent.setup();
    renderApp(<ReleasePage />);
    await user.click(screen.getByRole('button', { name: 'Release' }));
    const dialog = screen.getByRole('dialog', { name: 'Release 2.4' });
    expect(within(dialog).getByText('1 item isn’t finished')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Release notes')).toHaveValue('## New\n\n- Export rows (#12)');
    await user.click(within(dialog).getByRole('button', { name: 'Release' }));
    const [input, options] = m.putOut.mock.calls[0]!;
    expect(input).toEqual({ id: 'r1', input: { releaseNotes: '## New\n\n- Export rows (#12)', moveUnfinishedTo: 'r2' } });
    options.onError(new Error('down'));
    expect(m.toastError).toHaveBeenCalledWith('The release couldn’t be released.');
  });

  it.each([
    ['Take out of the release', { moveUnfinishedTo: null }],
    ['Keep in this release', {}],
  ])('can also: %s', async (choice, sent) => {
    const user = userEvent.setup();
    m.release = query(detail({ releaseNotes: 'Written before' }));
    renderApp(<ReleasePage />);
    await user.click(screen.getByRole('button', { name: 'Release' }));
    const dialog = screen.getByRole('dialog', { name: 'Release 2.4' });
    await user.click(within(dialog).getByRole('radio', { name: choice }));
    await user.click(within(dialog).getByRole('button', { name: 'Release' }));
    expect(m.putOut.mock.calls[0]![0]).toEqual({ id: 'r1', input: { releaseNotes: 'Written before', ...sent } });
  });

  it('reopens a released one, and edits its notes', async () => {
    const user = userEvent.setup();
    m.release = query(detail({ status: 'released', releasedAt: '2026-12-01T10:00:00.000Z', releaseNotes: '## New\n\n- Things' }));
    renderApp(<ReleasePage />);
    expect(screen.getByRole('heading', { name: 'New' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(m.reopen.mock.calls[0]![0]).toBe('r1');
    await user.click(screen.getByRole('button', { name: 'Edit release notes' }));
    await user.clear(screen.getByLabelText('Release notes', { selector: 'textarea' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(m.updateMutate.mock.calls[0]![0]).toEqual({ id: 'r1', input: { releaseNotes: null } });
  });

  it('says so when the release is gone or of another project, and retries a failure', async () => {
    m.release = query(undefined, { isError: true, error: new ApiError('Release not found', 404) });
    const first = renderApp(<ReleasePage />);
    expect(screen.getByText('This release doesn’t exist, or it was deleted.')).toBeInTheDocument();
    first.unmount();
    m.release = query(detail({ projectId: 'p2' }));
    const second = renderApp(<ReleasePage />);
    expect(screen.getByText('This release doesn’t exist, or it was deleted.')).toBeInTheDocument();
    second.unmount();
    m.release = query(undefined, { isError: true, error: new Error('down') });
    renderApp(<ReleasePage />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(m.refetch).toHaveBeenCalled();
  });
});
