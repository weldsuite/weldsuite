import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { AgentWithRuns } from '@/hooks/queries/use-agent-queries';

const state = vi.hoisted(() => ({ remove: vi.fn(), disable: vi.fn(), forget: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: state.error } }));
vi.mock('@/hooks/queries/use-agent-parity-queries', () => {
  const list = (item: object) => () => ({ data: [item], isLoading: false, isError: false });
  const mutation = (mutateAsync = vi.fn()) => () => ({ mutate: vi.fn(), mutateAsync, isPending: false });
  return {
    useAgentRoutines: list({ id: 'r1', name: 'Digest', instructions: 'Send it', scheduleKind: 'cron', cronExpr: '0 8 * * *', enabled: true }),
    useCreateAgentRoutine: mutation(),
    useDeleteAgentRoutine: mutation(state.remove),
    useTestAgentRoutine: mutation(),
    useUpdateAgentRoutine: mutation(),
    useAgentSkills: list({ id: 's1', name: 'Refunds' }),
    useCreateAgentSkill: mutation(),
    useDisableAgentSkill: mutation(state.disable),
    useAgentMemories: list({ id: 'm1', content: 'Write in Dutch' }),
    useCreateAgentMemory: mutation(),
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
