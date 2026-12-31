/** The fields under the assistant's screens: where the words go, and where there is no field. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ agent: true, ai: true, navigate: vi.fn() }));
vi.mock('@tanstack/react-router', async (original) => ({ ...(await original<object>()), useNavigate: () => env.navigate }));
vi.mock('@/lib/edition', async (original) => ({ ...(await original<object>()), isFeatureAvailable: () => env.ai, isModuleOffered: () => env.agent }));
// The rich field (mentions, files, voice) has its own tests.
vi.mock('@/components/weldagent/agent-chat-input', () => ({
  AgentChatInput: ({ value, onChange, onSubmit, placeholder, isSending }: {
    value: string; onChange: (text: string) => void; onSubmit: (text: string) => void; placeholder?: string; isSending?: boolean;
  }) => (
    <input aria-label={placeholder} value={value} disabled={isSending} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && onSubmit(value)} />
  ),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import { AskAgentComposer, AssistantComposer } from './composer';

const field = () => screen.getByRole('textbox', { name: 'Ask' });

beforeEach(() => {
  env.agent = true;
  env.ai = true;
  env.navigate.mockReset();
});

describe('AssistantComposer', () => {
  it('hands the words to the screen and empties itself, but sends no blanks', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<AssistantComposer placeholder="Ask" onSubmit={onSubmit} />);
    await user.type(field(), '   {Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(field(), 'What sells? {Enter}');
    expect(onSubmit).toHaveBeenCalledWith('What sells?');
    expect(field()).toHaveValue('');
  });

  it('waits while an answer is made', () => {
    renderWithProviders(<AssistantComposer placeholder="Ask" isSending onSubmit={vi.fn()} />);
    expect(field()).toBeDisabled();
  });
});

describe('AskAgentComposer', () => {
  it('opens a new chat with the question', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AskAgentComposer placeholder="Ask" />);
    await user.type(field(), ' {Enter}');
    expect(env.navigate).not.toHaveBeenCalled();
    await user.type(field(), 'Order mugs{Enter}');
    expect(env.navigate).toHaveBeenCalledWith({ to: '/new-chat', search: { prompt: 'Order mugs', conversation: undefined }, viewTransition: true });
  });

  it.each([['agent', () => (env.agent = false)], ['AI', () => (env.ai = false)]])('is not there without %s', (_what, turnOff) => {
    turnOff();
    renderWithProviders(<AskAgentComposer placeholder="Ask" />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
