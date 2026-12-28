import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ agents: [] as object[], reset: vi.fn(), agentIds: [] as (string | null)[] }));
vi.mock('@/lib/router', () => ({ usePathname: () => '/weldcrm' }));
vi.mock('@/hooks/queries/use-ai-chat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-ai-chat')>()),
  useWeldAgentChat: ({ agentId }: { agentId: string | null }) => {
    mocks.agentIds.push(agentId);
    return { messages: [], sendMessage: vi.fn(), retry: vi.fn(), reset: mocks.reset, isSending: false, error: null };
  },
}));
vi.mock('@/hooks/queries/use-agent-queries', () => ({ useAgents: () => ({ data: mocks.agents, isSuccess: true }) }));
vi.mock('@/app/agents/components/agent-state', () => ({ runsHere: () => true }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useBetaAppCodes: () => ({ data: new Set(['weldagent']) }) }));
vi.mock('./agent-chat-input', () => ({
  AgentChatInput: ({ placeholder }: { placeholder: string }) => <p>{placeholder}</p>,
  AgentSuggestions: () => null,
  getDefaultAgentSuggestions: () => [],
}));

import { I18nProvider } from '@weldsuite/i18n/provider';
import { getTranslations } from '@/lib/i18n';
import { WeldAgentPanel } from './weldagent-panel';

const t = getTranslations('common').ai.chat;

const renderPanel = (onClose = vi.fn()) =>
  render(
    <I18nProvider initialLanguage="en">
      <WeldAgentPanel isOpen onClose={onClose} />
    </I18nProvider>,
  );

describe('WeldAgentPanel header', () => {
  beforeEach(() => {
    mocks.agents = [];
    mocks.reset.mockReset();
    mocks.agentIds = [];
  });

  it('starts a new chat and closes', async () => {
    const onClose = vi.fn();
    renderPanel(onClose);
    expect(screen.getByTestId('weldagent-chat-title')).toHaveTextContent(t.untitledChat);
    expect(screen.queryByRole('button', { name: t.chooseAgent })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t.newChat }));
    expect(mocks.reset).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: t.close }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('picks which agent answers, and shows which one is not active', async () => {
    mocks.agents = [
      { id: 'agt_1', name: 'Quotes', status: 'active' },
      { id: 'agt_2', name: 'Returns', status: 'paused' },
    ];
    const user = userEvent.setup();
    renderPanel();
    const choose = screen.getByRole('button', { name: t.chooseAgent });
    expect(choose).toHaveTextContent(t.generalAgent);

    await user.click(choose);
    expect(screen.getByRole('menuitem', { name: /Returns/ })).toHaveTextContent(getTranslations('common').agents.status.paused);
    await user.click(screen.getByRole('menuitem', { name: 'Quotes' }));
    expect(choose).toHaveTextContent('Quotes');
    expect(mocks.agentIds.at(-1)).toBe('agt_1');
    expect(screen.getByText(t.messageAgent.replace('{name}', 'Quotes'))).toBeInTheDocument();

    await user.click(choose);
    await user.click(screen.getByRole('menuitem', { name: t.generalAgent }));
    expect(choose).toHaveTextContent(t.generalAgent);
  });
});
