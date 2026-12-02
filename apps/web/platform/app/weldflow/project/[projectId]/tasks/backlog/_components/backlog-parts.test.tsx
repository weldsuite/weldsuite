import { describe, expect, it, vi, beforeEach } from 'vitest';
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: (_id: unknown, picture?: string | null) => picture ?? undefined }));
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { ApiError } from '@weldsuite/api-client';
import { makeEnv, makeEpic, makeItem, makeSprint, renderApp } from './backlog-test-fixtures';
import { BacklogEnvProvider, useBacklogEnv, type BacklogEnv } from './backlog-context';
import { SectionDropZone, SectionEmptyRow } from './backlog-list';
import { BacklogRowOverlay, PointsChip, SortableBacklogRow } from './backlog-row';
import { BulkBar } from './bulk-bar';
import { EpicMenu, epicPercent } from './epic-menu';
import { ActiveSprintHeader, PlannedSprintHeader } from './sprint-sections';
import { BacklogBoard, DeleteBacklogItemsDialog } from './backlog-sections';

const m = vi.hoisted(() => ({
  startSprint: vi.fn(),
  updateSprint: vi.fn(),
  updateAgile: vi.fn(),
  reorder: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  push: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: m.toastError, success: m.toastSuccess } }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: m.push }),
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/hooks/queries/use-flow-agile-queries', () => ({
  useStartSprint: () => ({ mutate: m.startSprint, isPending: false }),
  useUpdateSprint: () => ({ mutate: m.updateSprint, isPending: false }),
  useUpdateTaskAgile: () => ({ mutateAsync: m.updateAgile }),
}));
vi.mock('@/hooks/queries/use-flow-agile-backlog-queries', () => ({
  agileBacklogKeys: { items: (id: string) => ['items', id] },
  useReorderItems: () => ({ mutateAsync: m.reorder }),
}));

beforeEach(() => vi.clearAllMocks());

const noop = async () => {};

/** Drags start after a few pixels, as on the page, so a click stays a click. */
function TestDnd({ children }: Readonly<{ children: React.ReactNode }>) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  return <DndContext sensors={sensors}>{children}</DndContext>;
}

function inEnv(env: BacklogEnv, ui: React.ReactNode) {
  return renderApp(
    <BacklogEnvProvider value={env}>
      <TestDnd>{ui}</TestDnd>
    </BacklogEnvProvider>,
  );
}

describe('backlog context', () => {
  it('refuses to be read outside the page', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Probe() {
      useBacklogEnv();
      return null;
    }
    expect(() => renderApp(<Probe />)).toThrow(/Backlog page/);
    spy.mockRestore();
  });
});

describe('PointsChip', () => {
  it('reads an estimate and a missing one', () => {
    renderApp(
      <>
        <PointsChip points={5} />
        <PointsChip points={null} />
      </>,
    );
    expect(screen.getByRole('img', { name: '5 story points' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Not estimated' })).toBeInTheDocument();
  });
});

describe('Backlog rows and the item menu', () => {
  const sprints = [makeSprint({ id: 's1', name: 'Sprint 1', status: 'active' }), makeSprint({ id: 's2', name: 'Sprint 2' })];
  const epics = [makeEpic({ id: 'e1', title: 'Checkout' }), makeEpic({ id: 'e2', title: 'Search' })];
  const items = [
    makeItem({ id: 'a', title: 'Alpha', number: 4, storyPoints: 3, assigneeName: 'Ada Lovelace', epicId: 'e1', sprintId: 's1' }),
    makeItem({ id: 'b', title: 'Beta', status: 'done', assigneeAvatar: 'https://img.test/b.png', assigneeName: 'Bob' }),
  ];

  function renderList(over: Partial<BacklogEnv> = {}) {
    const env = makeEnv({
      sprints,
      epics,
      epicsById: new Map(epics.map((e) => [e.id, e])),
      ...over,
    });
    inEnv(
      env,
      <SectionDropZone sectionId="backlog" items={items} label="Backlog list">
        {items.map((item) => (
          <SortableBacklogRow key={item.id} item={item} />
        ))}
      </SectionDropZone>,
    );
    return env;
  }

  it('names the section and shows the empty text of an empty one', () => {
    inEnv(
      makeEnv(),
      <SectionDropZone sectionId="backlog" items={[]} label="Backlog list">
        <SectionEmptyRow>nothing here</SectionEmptyRow>
      </SectionDropZone>,
    );
    expect(screen.getByRole('group', { name: 'Backlog list' })).toHaveTextContent('nothing here');
  });

  it('renders the row parts and wires select, open and the epic chip', async () => {
    const user = userEvent.setup();
    const env = renderList();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Assigned to Ada Lovelace' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Epic: Checkout' })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Select Alpha' }));
    expect(env.toggleSelected).toHaveBeenCalledWith('a');
    await user.click(screen.getByRole('button', { name: 'Open Alpha' }));
    expect(env.actions.open).toHaveBeenCalledWith('a');
  });

  it('has no select box or handle for a reader', () => {
    renderList({ canWrite: false });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Drag Alpha' })).toBeNull();
  });

  it('opens the menu with the actions button and runs Open', async () => {
    const user = userEvent.setup();
    const env = renderList();
    await user.click(screen.getByRole('button', { name: 'Actions for Alpha' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Open' }));
    expect(env.actions.open).toHaveBeenCalledWith('a');
  });

  it('changes the type from the menu', async () => {
    const user = userEvent.setup();
    const env = renderList();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Alpha' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Change type' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Bug/ }));
    expect(env.actions.changeType).toHaveBeenCalledWith(['a'], 'bug');
  });

  it('moves to a sprint and back to the backlog', async () => {
    const user = userEvent.setup();
    const env = renderList();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Alpha' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to sprint' }));
    // Alpha sits in Sprint 1: it can go back to the backlog or to Sprint 2.
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Sprint 2' }));
    expect(env.actions.moveToSprint).toHaveBeenCalledWith(['a'], 's2');
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Alpha' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to sprint' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Back to the backlog' }));
    expect(env.actions.moveToSprint).toHaveBeenCalledWith(['a'], null);
  });

  it('sets and clears the epic, turns into an epic and deletes', async () => {
    const user = userEvent.setup();
    const env = renderList();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Alpha' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Set epic' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Search' }));
    expect(env.actions.setEpic).toHaveBeenCalledWith(['a'], 'e2');

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Alpha' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Set epic' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'No epic' }));
    expect(env.actions.setEpic).toHaveBeenCalledWith(['a'], null);

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Alpha' }));
    await user.click(await screen.findByRole('menuitem', { name: /Turn into an epic/ }));
    expect(env.actions.turnIntoEpic).toHaveBeenCalledWith('a');

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Alpha' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(env.actions.requestDelete).toHaveBeenCalledWith(['a']);
  });

  it('says there are no sprints or epics to pick when there are none', async () => {
    const user = userEvent.setup();
    renderList({ sprints: [], epics: [], usesSprints: true });
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Beta' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to sprint' }));
    expect(await screen.findByText('No sprints to move to')).toBeInTheDocument();
    await user.keyboard('{Escape}{Escape}');
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Beta' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Set epic' }));
    expect(await screen.findByText('No epics yet')).toBeInTheDocument();
  });

  it('offers only Open to a reader', async () => {
    const user = userEvent.setup();
    renderList({ canWrite: false });
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Alpha' }));
    expect(await screen.findByRole('menuitem', { name: 'Open' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
    await user.keyboard('{Escape}');
  });

  it('applies a menu action to the whole selection and hides Turn into an epic then', async () => {
    const user = userEvent.setup();
    const env = renderList({ selected: new Set(['a', 'b']), targetsFor: () => ['a', 'b'], usesSprints: false });
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open Alpha' }));
    expect(screen.queryByRole('menuitem', { name: 'Move to sprint' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Turn into an epic/ })).toBeNull();
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(env.actions.requestDelete).toHaveBeenCalledWith(['a', 'b']);
  });
});

describe('BacklogRowOverlay', () => {
  it('draws the dragged row without its controls', () => {
    inEnv(
      makeEnv(),
      <BacklogRowOverlay item={makeItem({ id: 'a', title: 'Alpha', storyPoints: 2, assigneeName: 'Ada Lovelace' })} />,
    );
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open Alpha' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for Alpha' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Select Alpha' })).toBeDisabled();
  });
});

describe('BulkBar', () => {
  it('renders nothing without a selection or for a reader', () => {
    const clear = vi.fn();
    const first = inEnv(makeEnv(), <BulkBar ids={[]} onClear={clear} />);
    expect(screen.queryByRole('toolbar')).toBeNull();
    first.unmount();
    inEnv(makeEnv({ canWrite: false }), <BulkBar ids={['a']} onClear={clear} />);
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('runs every action on the selected ids', async () => {
    const user = userEvent.setup();
    const clear = vi.fn();
    const env = makeEnv({
      sprints: [makeSprint({ id: 's1', name: 'Sprint 1' })],
      epics: [makeEpic({ id: 'e1', title: 'Checkout' })],
    });
    inEnv(env, <BulkBar ids={['a', 'b']} onClear={clear} />);
    expect(screen.getByText('2 items selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Set type/ }));
    await user.click(await screen.findByRole('menuitem', { name: /Bug/ }));
    expect(env.actions.changeType).toHaveBeenCalledWith(['a', 'b'], 'bug');

    await user.click(screen.getByRole('button', { name: /Move to sprint/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sprint 1' }));
    expect(env.actions.moveToSprint).toHaveBeenCalledWith(['a', 'b'], 's1');
    await user.click(screen.getByRole('button', { name: /Move to sprint/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Back to the backlog' }));
    expect(env.actions.moveToSprint).toHaveBeenCalledWith(['a', 'b'], null);

    await user.click(screen.getByRole('button', { name: /Set epic/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Checkout' }));
    expect(env.actions.setEpic).toHaveBeenCalledWith(['a', 'b'], 'e1');
    await user.click(screen.getByRole('button', { name: /Set epic/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'No epic' }));
    expect(env.actions.setEpic).toHaveBeenCalledWith(['a', 'b'], null);

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(env.actions.requestDelete).toHaveBeenCalledWith(['a', 'b']);
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(clear).toHaveBeenCalled();
  });

  it('has no sprint menu on a project without sprints', () => {
    inEnv(makeEnv({ usesSprints: false }), <BulkBar ids={['a']} onClear={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Move to sprint/ })).toBeNull();
  });
});

describe('EpicMenu', () => {
  const epics = [
    makeEpic({ id: 'e1', title: 'Checkout', points: 10, donePoints: 4 }),
    makeEpic({ id: 'e2', title: 'Search', items: 4, done: 1 }),
  ];
  function picker(over: Partial<React.ComponentProps<typeof EpicMenu>> = {}) {
    const props = {
      epics,
      loading: false,
      failed: false,
      selected: null as string | null,
      onSelect: vi.fn(),
      naming: 'pbi' as const,
      featureLevel: false,
      projectId: 'p1',
      canCreate: true,
      onCreate: vi.fn(async () => {}),
      ...over,
    };
    const view = renderApp(<EpicMenu {...props} />);
    return { ...props, view };
  }
  const open = (user: ReturnType<typeof userEvent.setup>, label = 'All items') =>
    user.click(screen.getByRole('button', { name: `Epics: ${label}` }));

  it('computes the percentage from points, else items', () => {
    expect(epicPercent({ items: 0, done: 0, points: 0, donePoints: 0 })).toBe(0);
    expect(epicPercent({ items: 4, done: 1, points: 0, donePoints: 0 })).toBe(25);
    expect(epicPercent({ items: 4, done: 1, points: 10, donePoints: 4 })).toBe(40);
  });

  it('filters by an epic, by "without an epic" and by all items', async () => {
    const user = userEvent.setup();
    const props = picker();
    await open(user);
    expect(await screen.findByText('40%')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitemradio', { name: /Checkout/ }));
    expect(props.onSelect).toHaveBeenCalledWith('e1');
    await open(user);
    await user.click(await screen.findByRole('menuitemradio', { name: 'Items without an epic' }));
    expect(props.onSelect).toHaveBeenCalledWith('none');
    await open(user);
    await user.click(await screen.findByRole('menuitemradio', { name: 'All items' }));
    expect(props.onSelect).toHaveBeenCalledWith(null);
  });

  it('names the picked epic and opens its page', async () => {
    const user = userEvent.setup();
    picker({ selected: 'e1' });
    await open(user, 'Checkout');
    await user.click(await screen.findByRole('menuitem', { name: 'Open epic page' }));
    expect(m.push).toHaveBeenCalledWith(expect.stringContaining('e1'));
  });

  it('names the items without an epic', () => {
    picker({ selected: 'none' });
    expect(screen.getByRole('button', { name: 'Epics: Items without an epic' })).toBeInTheDocument();
  });

  it('shows the failed and empty states', async () => {
    const user = userEvent.setup();
    const first = picker({ failed: true, epics: [] });
    await open(user);
    expect(await screen.findByText('The epics couldn’t be loaded.')).toBeInTheDocument();
    first.view.unmount();
    picker({ epics: [] });
    await open(user);
    expect(await screen.findByText(/No epics yet/)).toBeInTheDocument();
  });

  it('creates an epic by title, and keeps the title when it fails', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(undefined);
    picker({ onCreate });
    await open(user);
    await user.click(await screen.findByRole('menuitem', { name: 'New epic' }));
    const input = await screen.findByPlaceholderText('Epic title');
    await user.type(input, '   {Enter}');
    expect(onCreate).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, 'Payments{Enter}');
    expect(onCreate).toHaveBeenCalledWith('Payments');
    expect(screen.getByPlaceholderText('Epic title')).toHaveValue('Payments');
    await user.type(screen.getByPlaceholderText('Epic title'), '{Enter}');
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(screen.queryByPlaceholderText('Epic title')).toBeNull();
  });

  it('says the epics are loading', async () => {
    const user = userEvent.setup();
    picker({ loading: true, epics: [] });
    await open(user);
    expect(await screen.findByText('Loading...')).toBeInTheDocument();
    expect(screen.queryByText(/No epics yet/)).toBeNull();
  });

  it('closes New epic with Escape or Cancel without creating', async () => {
    const user = userEvent.setup();
    const props = picker();
    const startNew = async () => {
      await open(user);
      await user.click(await screen.findByRole('menuitem', { name: 'New epic' }));
      await screen.findByPlaceholderText('Epic title');
    };
    await startNew();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByPlaceholderText('Epic title')).toBeNull());
    await startNew();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByPlaceholderText('Epic title')).toBeNull());
    expect(props.onCreate).not.toHaveBeenCalled();
  });

  it('offers no New epic when the user cannot create', async () => {
    const user = userEvent.setup();
    picker({ canCreate: false });
    await open(user);
    await screen.findByRole('menuitemradio', { name: 'All items' });
    expect(screen.queryByRole('menuitem', { name: 'New epic' })).toBeNull();
  });
});

describe('Sprint headers', () => {
  const sprintDates = { startDate: '2026-11-02T00:00:00.000Z', endDate: '2099-11-16T00:00:00.000Z' };

  it('summarises the active sprint with its goal, points and a link to the board', () => {
    const items = [makeItem({ id: 'a', storyPoints: 3, status: 'done' }), makeItem({ id: 'b', storyPoints: 5 })];
    inEnv(
      makeEnv(),
      <ActiveSprintHeader sprint={makeSprint({ id: 's1', name: 'Sprint 1', status: 'active', goal: 'Ship it', ...sprintDates })} items={items} projectId="p1" canWrite />,
    );
    expect(screen.getByText('Goal: Ship it')).toBeInTheDocument();
    expect(screen.getByText('3 of 8 points done')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open board' })).toHaveAttribute('href', '/weldflow/project/p1/sprints/s1');
  });

  it.each([
    ['2000-01-01T00:00:00.000Z', 'Ended'],
    [new Date().toISOString(), 'Ends today'],
  ])('labels an active sprint ending %s', (endDate, text) => {
    inEnv(
      makeEnv(),
      <ActiveSprintHeader sprint={makeSprint({ id: 's1', status: 'active', endDate, startDate: '1999-12-01T00:00:00.000Z' })} items={[]} projectId="p1" canWrite={false} />,
    );
    expect(screen.getByText(new RegExp(text))).toBeInTheDocument();
  });

  function planned(over: { forecast?: number | null; activeSprint?: ReturnType<typeof makeSprint>; canWrite?: boolean; goal?: string | null } = {}) {
    const sprint = makeSprint({ id: 's2', name: 'Sprint 2', goal: over.goal === undefined ? 'Old goal' : over.goal, ...sprintDates });
    inEnv(
      makeEnv(),
      <PlannedSprintHeader
        sprint={sprint}
        items={[makeItem({ id: 'a', storyPoints: 8 })]}
        forecast={over.forecast === undefined ? 5 : over.forecast}
        activeSprint={over.activeSprint}
        projectId="p1"
        canWrite={over.canWrite ?? true}
      />,
    );
  }

  it('starts the sprint and reports success and a refusal', async () => {
    const user = userEvent.setup();
    planned();
    await user.click(screen.getByRole('button', { name: 'Start sprint' }));
    const [vars, options] = m.startSprint.mock.calls[0]!;
    expect(vars).toEqual({ id: 's2' });
    options.onSuccess();
    expect(m.toastSuccess).toHaveBeenCalledWith('Sprint 2 started');
    options.onError(new ApiError('Another sprint is active', 409));
    expect(m.toastError).toHaveBeenCalledWith('Another sprint is active');
    options.onError(new Error('boom'));
    expect(m.toastError).toHaveBeenLastCalledWith('The sprint couldn’t be started.');
  });

  it('says to complete the active sprint instead of offering Start', () => {
    planned({ activeSprint: makeSprint({ id: 's1', name: 'Sprint 1', status: 'active' }) });
    expect(screen.queryByRole('button', { name: 'Start sprint' })).toBeNull();
    expect(screen.getByText('Complete Sprint 1 first')).toBeInTheDocument();
  });

  it('edits the goal from the menu, and clears it with an empty one', async () => {
    const user = userEvent.setup();
    planned();
    expect(screen.getByText('Goal: Old goal')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Actions for Sprint 2' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit goal' }));
    const goal = await screen.findByLabelText('Sprint goal');
    expect(goal).toHaveValue('Old goal');
    await user.clear(goal);
    await user.type(goal, 'New goal');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const [vars, options] = m.updateSprint.mock.calls[0]!;
    expect(vars).toEqual({ id: 's2', input: { goal: 'New goal' } });
    options.onError(new Error('x'));
    expect(m.toastError).toHaveBeenCalled();
    await user.clear(goal);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(m.updateSprint.mock.calls[1]![0]).toEqual({ id: 's2', input: { goal: null } });
    m.updateSprint.mock.calls[1]![1].onSuccess();
    expect(m.toastSuccess).toHaveBeenCalledWith('Goal saved');
  });

  it('drops a cancelled goal draft when Edit goal opens again', async () => {
    const user = userEvent.setup();
    planned();
    const openEditor = async () => {
      await user.click(screen.getByRole('button', { name: 'Actions for Sprint 2' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Edit goal' }));
      return screen.findByLabelText('Sprint goal');
    };
    const first = await openEditor();
    await user.clear(first);
    await user.type(first, 'Draft I discard');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByLabelText('Sprint goal')).toBeNull());
    expect(await openEditor()).toHaveValue('Old goal');
    expect(m.updateSprint).not.toHaveBeenCalled();
  });

  it('shows over the forecast', () => {
    planned({ forecast: 5 });
    expect(screen.getByText(/Over the forecast/)).toBeInTheDocument();
    expect(screen.getByText('8 points planned · forecast 5 points', { exact: false })).toBeInTheDocument();
  });

  it('shows within the forecast', () => {
    planned({ forecast: 20 });
    expect(screen.queryByText(/Over the forecast/)).toBeNull();
    expect(screen.getByTitle(/average velocity/)).toBeInTheDocument();
  });

  it('starts Edit goal empty for a sprint without a goal', async () => {
    const user = userEvent.setup();
    planned({ goal: null });
    await user.click(screen.getByRole('button', { name: 'Actions for Sprint 2' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit goal' }));
    expect(await screen.findByLabelText('Sprint goal')).toHaveValue('');
  });

  it('explains a missing forecast', () => {
    planned({ forecast: null, goal: null });
    expect(screen.getByTitle(/No forecast yet/)).toHaveTextContent('8 points planned');
    expect(screen.queryByText(/Goal:/)).toBeNull();
  });

  it('gives a reader neither Start nor the menu', () => {
    planned({ canWrite: false });
    expect(screen.queryByRole('button', { name: 'Start sprint' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for Sprint 2' })).toBeNull();
  });
});

describe('Backlog board', () => {
  const create = vi.fn((_sprintId: string | null) => vi.fn(noop));
  const baseCreate = { canWrite: true, types: ['epic', 'story', 'bug'] as never[], naming: 'pbi' as const, featureLevel: false, createInSection: create };
  const toolbar = { leftActionButtons: null, search: '', onSearchChange: vi.fn(), searchPlaceholder: 'Search items' };

  function board({
    sections,
    sprints = [],
    activeSprint,
    usesSprints = true,
    filtering = false,
    canWrite = true,
  }: {
    sections: Record<string, ReturnType<typeof makeItem>[]>;
    sprints?: ReturnType<typeof makeSprint>[];
    activeSprint?: ReturnType<typeof makeSprint>;
    usesSprints?: boolean;
    filtering?: boolean;
    canWrite?: boolean;
  }) {
    inEnv(
      makeEnv({ usesSprints, canWrite }),
      <BacklogBoard
        projectId="p1"
        sections={sections}
        itemsById={new Map(Object.values(sections).flat().map((i) => [i.id, i]))}
        allSprints={activeSprint ? [activeSprint, ...sprints] : sprints}
        usesSprints={usesSprints}
        activeSprint={activeSprint}
        plannedSprints={sprints}
        forecast={null}
        filtering={filtering}
        toolbar={toolbar}
        {...baseCreate}
        canWrite={canWrite}
      />,
    );
  }

  it('lists the backlog with its points, the unestimated hint and the quick create', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn(noop);
    create.mockReturnValue(onCreate);
    board({ sections: { backlog: [makeItem({ id: 'a', storyPoints: 2 }), makeItem({ id: 'b' })] } });
    expect(screen.getByRole('group', { name: 'Backlog' })).toBeInTheDocument();
    expect(screen.getByText('2 points estimated')).toBeInTheDocument();
    expect(screen.getByText('1 item has no estimate')).toBeInTheDocument();
    await user.type(screen.getByLabelText('New item title'), '/bug Broken link{Enter}');
    expect(create).toHaveBeenCalledWith(null);
    expect(onCreate).toHaveBeenCalledWith({ title: 'Broken link', type: 'bug' });
  });

  it('says when nothing matches the filter', () => {
    board({ sections: { backlog: [] }, usesSprints: false, filtering: true });
    expect(screen.getByText('No items match.')).toBeInTheDocument();
  });

  it('hides the quick create for a reader', () => {
    board({ sections: { backlog: [] }, canWrite: false });
    expect(screen.queryByLabelText('New item title')).toBeNull();
    expect(screen.getByText('The backlog is empty.')).toBeInTheDocument();
  });

  it('lists each planned sprint, empty ones too, with its own quick create', () => {
    const sprints = [makeSprint({ id: 's2', name: 'Sprint 2' }), makeSprint({ id: 's3', name: 'Sprint 3' })];
    // Sprint 3 has no entry in the sections at all: it still shows, empty.
    board({ sections: { s2: [makeItem({ id: 'a', title: 'Alpha', sprintId: 's2' })], backlog: [] }, sprints });
    expect(screen.getByRole('group', { name: 'Sprint 2' })).toHaveTextContent('Alpha');
    expect(screen.getByRole('group', { name: 'Sprint 3' })).toHaveTextContent('Nothing planned yet. Drag items in from the backlog.');
    expect(screen.getByPlaceholderText('Add an item to Sprint 2')).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith('s3');
  });

  it('lists the active sprint first, with its items and a link to its board', () => {
    const active = makeSprint({ id: 's1', name: 'Sprint 1', status: 'active' });
    const planned = makeSprint({ id: 's2', name: 'Sprint 2' });
    board({ sections: { s1: [makeItem({ id: 'a', title: 'Alpha', sprintId: 's1' })], s2: [], backlog: [makeItem({ id: 'b' })] }, sprints: [planned], activeSprint: active });
    const groups = screen.getAllByRole('group').map((group) => group.getAttribute('aria-label'));
    expect(groups).toEqual(['Sprint 1', 'Sprint 2', 'Backlog']);
    expect(screen.getByRole('group', { name: 'Sprint 1' })).toHaveTextContent('Alpha');
    expect(screen.getByRole('link', { name: 'Open board' })).toHaveAttribute('href', '/weldflow/project/p1/sprints/s1');
    expect(screen.getByText('Complete Sprint 1 first')).toBeInTheDocument();
  });

  it('folds a sprint to its header row from its name, and unfolds it again', async () => {
    const user = userEvent.setup();
    const sprints = [makeSprint({ id: 's2', name: 'Sprint 2' })];
    board({ sections: { s2: [makeItem({ id: 'a', title: 'Alpha', sprintId: 's2' })], backlog: [] }, sprints });
    const toggle = screen.getByRole('button', { name: 'Sprint 2' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: 'Sprint 2' })).toBeNull();
    expect(screen.queryByText('Alpha')).toBeNull();
    expect(screen.queryByPlaceholderText('Add an item to Sprint 2')).toBeNull();
    expect(screen.getByRole('group', { name: 'Backlog' })).toBeInTheDocument();
    await user.click(toggle);
    expect(screen.getByRole('group', { name: 'Sprint 2' })).toHaveTextContent('Alpha');
  });

  it('picks a row up with the keyboard from the row itself, not from a control inside it', async () => {
    // dnd-kit scrolls the picked-up row into view; jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView ??= () => {};
    board({ sections: { backlog: [makeItem({ id: 'a', title: 'Alpha' })] } });
    const row = screen.getByRole('button', { name: 'Drag Alpha' });
    fireEvent.keyDown(screen.getByRole('checkbox', { name: 'Select Alpha' }), { key: ' ', code: 'Space' });
    expect(row).not.toHaveAttribute('aria-pressed');
    fireEvent.keyDown(row, { key: ' ', code: 'Space' });
    await waitFor(() => expect(row).toHaveAttribute('aria-pressed', 'true'));
  });

  it('shows only the backlog without sprints', () => {
    board({ sections: { backlog: [makeItem({ id: 'b' })] }, usesSprints: false });
    expect(screen.getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual(['Backlog']);
    expect(screen.queryByRole('button', { name: 'Start sprint' })).toBeNull();
  });

  it('confirms a delete of one or several items', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(noop);
    const onCancel = vi.fn();
    const byId = new Map([['a', makeItem({ id: 'a', title: 'Alpha' })]]);
    const view = renderApp(<DeleteBacklogItemsDialog pendingDelete={['a']} itemsById={byId} loading={false} onCancel={onCancel} onConfirm={onConfirm} />);
    expect(screen.getByText(/“Alpha” and its subtasks/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    view.unmount();
    renderApp(<DeleteBacklogItemsDialog pendingDelete={['a', 'b']} itemsById={byId} loading={false} onCancel={onCancel} onConfirm={onConfirm} />);
    expect(screen.getByText('Delete 2 items?')).toBeInTheDocument();
  });

  it('renders no dialog when nothing is pending', () => {
    renderApp(<DeleteBacklogItemsDialog pendingDelete={null} itemsById={new Map()} loading={false} onCancel={vi.fn()} onConfirm={noop} />);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
