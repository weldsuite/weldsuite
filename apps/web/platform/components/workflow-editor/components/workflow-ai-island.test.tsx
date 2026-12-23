import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { WorkflowAiIsland } from './workflow-ai-island';

const mocks = vi.hoisted(() => ({ generate: vi.fn(), outOfCredits: false }));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/hooks/use-ai-credits-toast', () => ({ useAiCreditsToast: () => () => mocks.outOfCredits }));
vi.mock('@/hooks/queries/use-automation-queries', () => ({ useGenerateWorkflow: () => ({ isPending: false, mutateAsync: mocks.generate }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.outOfCredits = false;
});

/** The island, opened, with a prompt sent. */
async function ask(prompt: string) {
  const onApply = vi.fn();
  render(
    <I18nProvider initialLanguage="en">
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowAiIsland onApply={onApply} />
      </QueryClientProvider>
    </I18nProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByTestId('weldconnect-ai-pill'));
  const field = await screen.findByRole('textbox');
  await user.click(field);
  await user.paste(prompt);
  await user.keyboard('{Enter}');
  await waitFor(() => expect(mocks.generate).toHaveBeenCalled());
  return onApply;
}

describe('the AI island of the workflow editor', () => {
  it('hands over the draft with what its review flagged', async () => {
    const workflow = { name: 'Welcome' };
    mocks.generate.mockResolvedValue({ data: { workflow, warnings: ['Check the address'] } });
    const onApply = await ask('Welcome new leads');
    expect(mocks.generate).toHaveBeenCalledWith('Welcome new leads');
    await waitFor(() => expect(onApply).toHaveBeenCalledWith(workflow, ['Check the address']));
  });

  it('sends no more than the server takes', async () => {
    mocks.generate.mockResolvedValue({ data: { workflow: {}, warnings: [] } });
    await ask('x'.repeat(2100));
    expect(mocks.generate.mock.calls[0]![0]).toHaveLength(2000);
  });

  it('says why nothing came of it, unless the credits toast already did', async () => {
    mocks.generate.mockRejectedValue(new Error('Missing permission'));
    const onApply = await ask('Welcome new leads');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('You do not have permission to generate workflows with AI.'));
    expect(onApply).not.toHaveBeenCalled();
  });

  it('has a plain message for anything else', async () => {
    mocks.generate.mockRejectedValue('offline');
    await ask('Welcome new leads');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringMatching(/permission/));
  });

  it('leaves running out of credits to its own toast', async () => {
    mocks.outOfCredits = true;
    mocks.generate.mockRejectedValue(new Error('No credits'));
    const onApply = await ask('Welcome new leads');
    await act(() => new Promise((done) => setTimeout(done)));
    expect(onApply).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveTextContent('Welcome new leads');
  });
});
