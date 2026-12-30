import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { software } from './test-question';

const env = vi.hoisted(() => ({ may: true, items: [] as unknown[], review: vi.fn(), all: vi.fn() }));

vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.may }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/components/object-panel/record-link', () => ({ RecordLink: ({ label }: { label: string }) => <span>{label}</span> }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => ({
  AskQuestionDialog: ({ defaultText }: { defaultText: string }) => <p>{defaultText}</p>,
}));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatDate: (d: string) => d, formatMoney: (a: string) => `€${a}` }),
}));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useWorkspaceMembers: () => ({ data: { data: [{ userId: 'user_mila', name: 'Mila Jansen' }] } }),
}));
vi.mock('@/hooks/queries/use-weldbooks-questions-queries', () => ({
  isQuestionsAvailable: () => true,
  useSetJournalEntryReview: () => ({ mutate: env.review, isPending: false }),
  useReviewJournalEntriesBulk: () => ({ mutate: env.all, isPending: false }),
}));
vi.mock('@/hooks/queries/use-weldbooks-assistant-queries', () => ({
  useAnswersToReview: () => ({ data: { items: env.items, total: env.items.length } }),
}));

import { renderWithProviders } from '../banking/components/test-utils';
import { AnswersToReview } from './answers-to-review';

const item = (id: string, name: string) => ({
  id,
  counterpartyName: name,
  amount: '-389.00',
  currency: 'EUR',
  date: '2027-01-08',
  account: software,
  journalEntryId: `je_${id}`,
  bookedBy: 'user_mila',
});

describe('What I was not sure about', () => {
  beforeEach(() => {
    Object.assign(env, { may: true, items: [item('1', 'Elektro Smit')] });
    env.review.mockReset();
    env.all.mockReset();
  });

  it('is not there without the right to review, or with nothing to look at', () => {
    env.may = false;
    const { container, unmount } = renderWithProviders(<AnswersToReview />);
    expect(container.querySelector('section')).toBeNull();
    unmount();
    Object.assign(env, { may: true, items: [] });
    expect(renderWithProviders(<AnswersToReview />).container.querySelector('section')).toBeNull();
  });

  it('agrees with an answer, and takes that back', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AnswersToReview />);
    expect(screen.getByText('Mila said: Software')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Agree: Elektro Smit' }));
    expect(env.review.mock.lastCall?.[0]).toEqual({ journalEntryId: 'je_1', reviewed: true });
    act(() => env.review.mock.lastCall?.[1].onSuccess());
    expect(screen.getByText('You agreed.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo: Elektro Smit' }));
    expect(env.review.mock.lastCall?.[0]).toEqual({ journalEntryId: 'je_1', reviewed: false });
  });

  it('asks who answered, and agrees with all at once', async () => {
    const user = userEvent.setup();
    env.items = [item('1', 'Elektro Smit'), item('2', 'Lampenhuis')];
    renderWithProviders(<AnswersToReview />);
    await user.click(screen.getAllByRole('button', { name: 'Ask Mila' })[0]!);
    expect(screen.getByText('Is it right that Elektro Smit of €389.00 is booked to Software?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Agree with all of these' }));
    expect(env.all.mock.lastCall?.[0]).toEqual(['je_1', 'je_2']);
  });
});
