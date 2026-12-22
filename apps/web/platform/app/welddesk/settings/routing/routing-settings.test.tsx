/**
 * The routing rules settings page: the ordered list (framed table that keeps
 * its header when empty), the row menu, the on/off switch and what each
 * change saves.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { DeskRoutingRule } from '@/hooks/queries/use-desk-routing-queries';
import type { RoutingFormValues } from './routing-form';
import type { RoutingOptions } from './routing-rule-editor';

const state = vi.hoisted(() => ({
  rules: undefined as unknown[] | undefined,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  canEdit: true,
  pending: false,
  save: vi.fn<(rules: unknown[]) => Promise<unknown>>(),
  editor: null as null | {
    open: boolean;
    rule: { id: string; name: string } | null;
    options: unknown;
    onSave: (values: unknown) => Promise<boolean>;
  },
}));

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.canEdit }));
vi.mock('@/app/settings/apps/skeletons', () => ({
  SettingsTabListSkeleton: () => <div data-testid="list-skeleton" />,
}));
vi.mock('@/hooks/queries/use-desk-queries', () => ({
  useDeskAttributeOptions: () => ({
    data: {
      ticketTypes: [{ id: 'ttyp_bug', name: 'Bug' }],
      tags: [{ tag: 'vip' }],
    },
  }),
}));
vi.mock('@/hooks/queries/use-desk-routing-queries', () => ({
  useDeskRoutingRules: () => ({
    data: state.rules,
    isLoading: state.isLoading,
    isError: state.isError,
    refetch: state.refetch,
  }),
  useDeskTeams: () => ({
    data: [
      { id: 'dept_t2', name: 'Tier 2', isActive: true },
      { id: 'dept_old', name: 'Old team', isActive: false },
    ],
  }),
  useDeskTeamMembers: () => ({
    data: [
      { memberId: 'mem_a', userId: 'user_a', name: 'Alice', email: 'alice@acme.test' },
      { memberId: 'mem_b', userId: 'user_b', name: 'bob@acme.test', email: 'bob@acme.test' },
    ],
  }),
  useSaveDeskRoutingRules: () => ({ mutateAsync: state.save, isPending: state.pending }),
}));
// The editor has its own tests; here only what the page hands it matters.
vi.mock('./routing-rule-editor', () => ({
  RoutingRuleEditor: (props: {
    open: boolean;
    rule: { id: string; name: string } | null;
    options: unknown;
    onSave: (values: unknown) => Promise<boolean>;
  }) => {
    state.editor = props;
    if (!props.open) return null;
    const values: RoutingFormValues = {
      name: 'Escalate',
      enabled: true,
      channels: [],
      ticketTypeIds: [],
      tags: [],
      priorities: [],
      departmentIds: [],
      departmentId: 'dept_t2',
      assigneeId: '',
      priority: null,
      addTags: [],
    };
    return (
      <div data-testid="rule-editor">
        <span>{props.rule ? `editing ${props.rule.name}` : 'new rule'}</span>
        <button type="button" onClick={() => void props.onSave(values)}>
          save editor
        </button>
      </div>
    );
  },
}));

import { RoutingSettings } from './routing-settings';

const t = en.helpdesk.routing;
const ROW_MENU = 'Open row actions';

const rule = (id: string, extra: Partial<DeskRoutingRule> = {}): DeskRoutingRule => ({
  id,
  name: `Rule ${id}`,
  enabled: true,
  conditions: {},
  actions: {},
  ...extra,
});

async function openRowMenu(index: number) {
  const user = userEvent.setup();
  await user.click(screen.getAllByRole('button', { name: ROW_MENU })[index]!);
  return user;
}

beforeEach(() => {
  state.isLoading = false;
  state.isError = false;
  state.canEdit = true;
  state.pending = false;
  state.editor = null;
  state.refetch.mockReset();
  state.save.mockReset().mockResolvedValue(undefined);
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  state.rules = [
    rule('a', {
      name: 'VIP to Tier 2',
      conditions: { channels: ['email', 'phone'], tags: ['vip'], ticketTypeIds: ['ttyp_bug'], priorities: ['high'], departmentIds: ['dept_old'] },
      actions: { departmentId: 'dept_t2', assigneeId: 'user_a', priority: 'urgent', addTags: ['escalated'] },
    }),
    rule('b', { name: 'Catch all', enabled: false }),
  ];
});

afterEach(() => cleanup());

describe('the rules list', () => {
  it('keeps the table with its headers and one muted line when there are no rules', () => {
    state.rules = [];
    render(<RoutingSettings />);
    expect(screen.getByText(t.empty.title)).toBeInTheDocument();
    expect(screen.getByText(t.list.columns.rule)).toBeInTheDocument();
    expect(screen.getByText(t.list.columns.active)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.newRule })).toBeInTheDocument();
    expect(screen.getByText(t.appliesNote)).toBeInTheDocument();
  });

  it('treats a rule list that has not arrived as empty', () => {
    state.rules = undefined;
    render(<RoutingSettings />);
    expect(screen.getByText(t.empty.title)).toBeInTheDocument();
  });

  it('shows a skeleton while loading and an error with retry when it fails', () => {
    state.isLoading = true;
    const { unmount } = render(<RoutingSettings />);
    expect(screen.getByTestId('list-skeleton')).toBeInTheDocument();
    unmount();

    state.isLoading = false;
    state.isError = true;
    render(<RoutingSettings />);
    expect(screen.getByText(t.loadError)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(state.refetch).toHaveBeenCalled();
  });

  it('summarises each rule: its position, what it matches and what it does', () => {
    render(<RoutingSettings />);
    const rows = screen.getAllByTestId('routing-rule-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('VIP to Tier 2')).toBeInTheDocument();
    const summary = rows[0]!.textContent ?? '';
    expect(summary).toContain('channel Email or Phone');
    expect(summary).toContain('type Bug');
    expect(summary).toContain('tagged vip');
    expect(summary).toContain('priority High');
    expect(summary).toContain('team Old team');
    expect(summary).toContain('move to Tier 2');
    expect(summary).toContain('assign to Alice');
    expect(summary).toContain('set priority to Urgent');
    expect(summary).toContain('add escalated');
    expect(within(rows[1]!).getByText(`${t.list.matchesAll} ${t.summary.then} ${t.list.noActions}`)).toBeInTheDocument();
    expect(screen.getAllByTitle(t.list.orderTitle).map((el) => el.textContent)).toEqual(['1', '2']);
    expect(screen.getByRole('switch', { name: 'Turn Catch all on or off' })).not.toBeChecked();
  });

  it('hands the editor the teams that are on, and tells apart members who share a name by email', () => {
    render(<RoutingSettings />);
    const options = state.editor!.options as RoutingOptions;
    expect(options.teams).toEqual([{ value: 'dept_t2', label: 'Tier 2' }]);
    expect(options.ticketTypes).toEqual([{ value: 'ttyp_bug', label: 'Bug' }]);
    expect(options.tags).toEqual(['vip']);
    expect(options.members).toEqual([
      { value: 'user_a', label: 'Alice', description: 'alice@acme.test' },
      { value: 'user_b', label: 'bob@acme.test', description: undefined },
    ]);
  });

  it('switches a rule on, saving the whole list', async () => {
    render(<RoutingSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Turn Catch all on or off' }));
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1));
    const sent = state.save.mock.calls[0]![0] as DeskRoutingRule[];
    expect(sent.map((r) => [r.id, r.enabled])).toEqual([
      ['a', true],
      ['b', true],
    ]);
    expect(toast.success).toHaveBeenCalledWith(t.toast.saved);
  });

  it('says so when saving fails', async () => {
    state.save.mockRejectedValueOnce(new Error('boom'));
    render(<RoutingSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Turn Catch all on or off' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(t.toast.saveFailed));
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('the row menu', () => {
  it('moves a rule down, and a rule up', async () => {
    render(<RoutingSettings />);
    let user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: t.list.moveDown }));
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1));
    expect((state.save.mock.calls[0]![0] as DeskRoutingRule[]).map((r) => r.id)).toEqual(['b', 'a']);

    user = await openRowMenu(1);
    await user.click(await screen.findByRole('menuitem', { name: t.list.moveUp }));
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2));
    expect((state.save.mock.calls[1]![0] as DeskRoutingRule[]).map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('disables Move up on the first rule and Move down on the last', async () => {
    render(<RoutingSettings />);
    await openRowMenu(0);
    expect(await screen.findByRole('menuitem', { name: t.list.moveUp })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: t.list.moveDown })).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: t.list.moveUp })).not.toBeInTheDocument());

    await openRowMenu(1);
    expect(await screen.findByRole('menuitem', { name: t.list.moveDown })).toHaveAttribute('aria-disabled', 'true');
  });

  it('opens the editor from Edit and from a click on the row', async () => {
    render(<RoutingSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: en.common.actions.edit }));
    expect(await screen.findByText('editing VIP to Tier 2')).toBeInTheDocument();
    cleanup();

    render(<RoutingSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Catch all' }));
    expect(await screen.findByText('editing Catch all')).toBeInTheDocument();
  });

  it('deletes a rule after confirming', async () => {
    render(<RoutingSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: t.delete.confirm }));
    expect(await screen.findByText(t.delete.title)).toBeInTheDocument();
    expect(screen.getByText(t.delete.description.replace('{name}', 'VIP to Tier 2'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t.delete.confirm }));
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1));
    expect((state.save.mock.calls[0]![0] as DeskRoutingRule[]).map((r) => r.id)).toEqual(['b']);
    expect(toast.success).toHaveBeenCalledWith(t.toast.deleted);
    await waitFor(() => expect(screen.queryByText(t.delete.title)).not.toBeInTheDocument());
  });

  it('keeps the confirm dialog open when the delete fails', async () => {
    state.save.mockRejectedValueOnce(new Error('boom'));
    render(<RoutingSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: t.delete.confirm }));
    fireEvent.click(await screen.findByRole('button', { name: t.delete.confirm }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(t.toast.saveFailed));
    expect(screen.getByText(t.delete.title)).toBeInTheDocument();
  });
});

describe('the rule editor', () => {
  it('appends a new rule to the list when saved', async () => {
    render(<RoutingSettings />);
    fireEvent.click(screen.getByTestId('routing-rule-new'));
    expect(await screen.findByText('new rule')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save editor' }));
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1));
    const sent = state.save.mock.calls[0]![0] as DeskRoutingRule[];
    expect(sent.map((r) => r.id).slice(0, 2)).toEqual(['a', 'b']);
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatchObject({ name: 'Escalate', actions: { departmentId: 'dept_t2' } });
  });

  it('replaces the rule it edits', async () => {
    render(<RoutingSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Catch all' }));
    fireEvent.click(await screen.findByRole('button', { name: 'save editor' }));
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1));
    const sent = state.save.mock.calls[0]![0] as DeskRoutingRule[];
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ id: 'b', name: 'Escalate' });
  });
});

describe('without welddesk:settings:update', () => {
  it('is read-only: no new button, no row menu, no row click, a disabled switch', () => {
    state.canEdit = false;
    render(<RoutingSettings />);
    expect(screen.queryByTestId('routing-rule-new')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Turn VIP to Tier 2 on or off' })).toBeDisabled();
    fireEvent.click(screen.getByText('VIP to Tier 2'));
    expect(screen.queryByTestId('rule-editor')).not.toBeInTheDocument();
  });
});
