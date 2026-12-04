import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

type SummaryAnswer = {
  success: boolean;
  data?: { summary?: string };
  error?: { code: string; message: string };
};
type MutateOptions = { onSuccess?: (answer: SummaryAnswer) => void; onError?: (error: unknown) => void };

const hooks = vi.hoisted(() => ({
  mutate: vi.fn<(input: Record<string, unknown>, options?: MutateOptions) => void>(),
  isPending: false,
  creditsToast: vi.fn<(error: unknown) => boolean>(),
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useInboxSummary: () => ({ mutate: hooks.mutate, isPending: hooks.isPending }),
}));
vi.mock('@/hooks/use-ai-credits-toast', () => ({ useAiCreditsToast: () => hooks.creditsToast }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/components/ai/mail-ai-badge', () => ({ MailAiBadge: () => null }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english }) };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SummaryClient } from './summary-client';

/** Each call to the endpoint answers with the next of `answers`. */
function answerWith(...answers: SummaryAnswer[]) {
  const queue = [...answers];
  hooks.mutate.mockImplementation((_input, options) => {
    const answer = queue.shift();
    if (answer) options?.onSuccess?.(answer);
  });
}

describe('SummaryClient (WeldMail inbox summary)', () => {
  beforeEach(() => {
    hooks.mutate.mockReset();
    hooks.isPending = false;
    hooks.creditsToast.mockReset().mockReturnValue(false);
  });

  it('generates a summary on open and shows its text', () => {
    answerWith({ success: true, data: { summary: 'Two invoices are **awaiting payment**.' } });

    render(<SummaryClient />);

    expect(hooks.mutate).toHaveBeenCalledTimes(1);
    expect(screen.getByText('awaiting payment')).toBeTruthy();
  });

  it('asks the backend for a new summary when Refresh is clicked, and shows it', async () => {
    answerWith(
      { success: true, data: { summary: 'First summary' } },
      { success: true, data: { summary: 'Second summary' } },
    );
    render(<SummaryClient />);
    expect(screen.getByText('First summary')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: en.mail.ai.refresh }));

    expect(hooks.mutate).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Second summary')).toBeTruthy();
    expect(screen.queryByText('First summary')).toBeNull();
  });

  it('shows a loading state while the summary is generated', () => {
    hooks.isPending = true;

    render(<SummaryClient />);

    const button = screen.getByRole('button', { name: en.mail.ai.generating });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe(en.mail.ai.generating);
  });

  it('shows an error when the backend refuses', () => {
    answerWith({ success: false, error: { code: 'ai_request_failed', message: 'The model failed' } });

    render(<SummaryClient />);

    expect(screen.getByRole('alert').textContent).toBe(en.mail.ai.summaryFailed);
  });

  it('shows an error when the request fails', () => {
    hooks.mutate.mockImplementation((_input, options) => options?.onError?.(new Error('network down')));

    render(<SummaryClient />);

    expect(screen.getByRole('alert').textContent).toBe(en.mail.ai.summaryFailed);
  });

  it('hands an out-of-credits answer to the top-up toast', () => {
    const answer = { success: false, error: { code: 'insufficient_credits', message: 'Insufficient credits.' } };
    answerWith(answer);
    hooks.creditsToast.mockReturnValue(true);

    render(<SummaryClient />);

    expect(hooks.creditsToast).toHaveBeenCalledWith(answer);
    expect(screen.getByRole('alert').textContent).toBe(en.mail.ai.summaryFailed);
  });

  it('translates the answer for an inbox with nothing to summarise', () => {
    answerWith({ success: true, data: { summary: 'No recent messages to summarise.' } });

    render(<SummaryClient />);

    expect(screen.getByText(en.mail.ai.summaryNothingRecent)).toBeTruthy();
  });
});
