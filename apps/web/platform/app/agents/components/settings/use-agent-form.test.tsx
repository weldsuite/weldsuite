import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { AgentWithRuns } from '@/hooks/queries/use-agent-queries';

const { save } = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('@/hooks/queries/use-agent-queries', () => ({
  useUpdateAgent: () => ({ mutateAsync: save, isPending: false }),
}));

import { useAgentForm } from './use-agent-form';

const agent = {
  id: 'agt_1',
  name: 'Ada',
  description: null,
  systemPrompt: 'Be kind.',
  modelId: 'default',
  permissions: [],
} as unknown as AgentWithRuns;

it('keeps what is typed while a save is under way, and still counts it as unsaved', async () => {
  let done: (result: unknown) => void = () => {};
  save.mockImplementation(() => new Promise((resolve) => (done = resolve)));
  const { result } = renderHook(() => useAgentForm(agent));

  act(() => result.current.set('name', ' Ada L '));
  act(() => result.current.set('systemPrompt', 'Be kind and brief.'));
  let saving: Promise<void> = Promise.resolve();
  act(() => {
    saving = result.current.save();
  });
  act(() => result.current.set('systemPrompt', 'Be kind and brief. Use Dutch.'));
  await act(async () => {
    done({ data: { ...agent, name: 'Ada L', systemPrompt: 'Be kind and brief.' } });
    await saving;
  });

  expect(result.current.values.systemPrompt).toBe('Be kind and brief. Use Dutch.');
  expect(result.current.values.name).toBe('Ada L');
  expect(result.current.dirty).toBe(true);

  act(() => result.current.reset());
  expect(result.current.values.systemPrompt).toBe('Be kind and brief.');
  expect(result.current.dirty).toBe(false);
});
