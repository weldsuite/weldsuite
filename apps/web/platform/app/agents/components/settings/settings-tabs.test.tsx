import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { AgentWithRuns } from '@/hooks/queries/use-agent-queries';

const state = vi.hoisted(() => ({ remove: vi.fn(), disable: vi.fn(), forget: vi.fn(), error: vi.fn(), addSkill: vi.fn(), addMemory: vi.fn(), addRoutine: vi.fn() }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: state.error } }));
vi.mock('@/hooks/queries/use-agent-parity-queries', () => {
  const list = (item: object) => () => ({ data: [item], isLoading: false, isError: false });
  const mutation = (mutateAsync = vi.fn(), mutate = vi.fn()) => () => ({ mutate, mutateAsync, isPending: false });
  return {
    useAgentRoutines: list({ id: 'r1', name: 'Digest', instructions: 'Send it', scheduleKind: 'cron', cronExpr: '0 8 * * *', enabled: true }),
    useCreateAgentRoutine: mutation(state.addRoutine),
    useDeleteAgentRoutine: mutation(state.remove),
    useTestAgentRoutine: mutation(),
    useUpdateAgentRoutine: mutation(),
    useAgentSkills: list({ id: 's1', name: 'Refunds' }),
    useCreateAgentSkill: mutation(state.addSkill),
    useDisableAgentSkill: mutation(state.disable),
    useAgentMemories: list({ id: 'm1', content: 'Write in Dutch' }),
    useCreateAgentMemory: mutation(undefined, state.addMemory),
    useDeleteAgentMemory: mutation(state.forget),
  };
});

import { KnowledgeTab } from './knowledge-tab';
import { RoutinesTab } from './routines-tab';
import { useSettingsDrafts } from './settings-drafts';

const t = en.common.agents.detail.parity;
const agent = { id: 'agt_1', eventSubscriptions: [] } as unknown as AgentWithRuns;

/** The sheet, reduced to its drafts and the tab that is open. */
function Sheet({ tab }: Readonly<{ tab: 'routines' | 'knowledge' }>) {
  const drafts = useSettingsDrafts();
  return tab === 'routines' ? <RoutinesTab agent={agent} drafts={drafts} /> : <KnowledgeTab agentId="agt_1" drafts={drafts} />;
}

beforeEach(() => vi.clearAllMocks());

describe('what is typed in a settings tab', () => {
  it('is still there after looking at another tab', () => {
    const view = render(<Sheet tab="routines" />);
    fireEvent.click(screen.getByRole('button', { name: t.routines.add }));
    fireEvent.change(screen.getByPlaceholderText(t.routines.namePlaceholder), { target: { value: 'Weekly report' } });
    fireEvent.change(screen.getByPlaceholderText(t.routines.instructionsPlaceholder), { target: { value: 'Count the tickets' } });

    view.rerender(<Sheet tab="knowledge" />);
    fireEvent.click(screen.getByRole('button', { name: t.skills.add }));
    fireEvent.change(screen.getByPlaceholderText(t.skills.namePlaceholder), { target: { value: 'Returns' } });

    view.rerender(<Sheet tab="routines" />);
    expect(screen.getByPlaceholderText(t.routines.namePlaceholder)).toHaveValue('Weekly report');
    expect(screen.getByPlaceholderText(t.routines.instructionsPlaceholder)).toHaveValue('Count the tickets');

    view.rerender(<Sheet tab="knowledge" />);
    expect(screen.getByPlaceholderText(t.skills.namePlaceholder)).toHaveValue('Returns');
  });
});

describe('deleting', () => {
  it.each([
    ['a routine', 'routines', t.routines.delete, state.remove, 'r1'],
    ['a skill', 'knowledge', t.skills.disable, state.disable, 's1'],
    ['a memory', 'knowledge', t.memory.delete, state.forget, 'm1'],
  ] as const)('%s asks first', async (_name, tab, label, remove, id) => {
    remove.mockRejectedValueOnce('offline').mockResolvedValueOnce(undefined);
    render(<Sheet tab={tab} />);
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(remove).not.toHaveBeenCalled();

    // It fails once: the question stays open to try again.
    const confirm = () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: label }));
    confirm();
    await waitFor(() => expect(state.error).toHaveBeenCalledOnce());
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', { name: label })).toBeEnabled());
    confirm();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(remove).toHaveBeenLastCalledWith(id);
  });
});

describe('adding', () => {
  const type = (placeholder: string, value: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('saves a skill and closes its form', async () => {
    render(<Sheet tab="knowledge" />);
    press(t.skills.add);
    type(t.skills.namePlaceholder, 'Returns');
    type(t.skills.instructionsPlaceholder, 'Ask for the order number first.');
    press(t.skills.save);
    await waitFor(() => expect(screen.queryByPlaceholderText(t.skills.namePlaceholder)).toBeNull());
    expect(state.addSkill).toHaveBeenCalledWith({ name: 'Returns', instructions: 'Ask for the order number first.' });
  });

  it('drops a skill and a routine that are cancelled', () => {
    const view = render(<Sheet tab="knowledge" />);
    press(t.skills.add);
    press(en.common.agents.actions.cancel);
    expect(screen.queryByPlaceholderText(t.skills.namePlaceholder)).toBeNull();

    view.rerender(<Sheet tab="routines" />);
    press(t.routines.add);
    press(en.common.agents.actions.cancel);
    expect(screen.queryByPlaceholderText(t.routines.namePlaceholder)).toBeNull();
  });

  it('empties the memory box once the memory is saved', () => {
    state.addMemory.mockImplementation((_text: string, options: { onSuccess: () => void }) => options.onSuccess());
    render(<Sheet tab="knowledge" />);
    type(t.memory.placeholder, ' Write short answers ');
    press(t.memory.save);
    expect(state.addMemory).toHaveBeenCalledWith('Write short answers', expect.anything());
    expect(screen.getByPlaceholderText(t.memory.placeholder)).toHaveValue('');
  });

  it('creates a routine that asks for approval', async () => {
    render(<Sheet tab="routines" />);
    press(t.routines.add);
    type(t.routines.namePlaceholder, 'Weekly report');
    type(t.routines.instructionsPlaceholder, 'Count the open tickets and send them');
    const [approval] = screen.getAllByRole('switch').filter((box) => box.closest('label')?.textContent?.includes(t.routines.requireApproval));
    const before = approval.getAttribute('aria-checked') === 'true';
    fireEvent.click(approval);
    press(t.routines.create);
    await waitFor(() => expect(screen.queryByPlaceholderText(t.routines.namePlaceholder)).toBeNull());
    expect(state.addRoutine).toHaveBeenCalledWith(expect.objectContaining({ name: 'Weekly report', requireApproval: !before }));
  });
});
