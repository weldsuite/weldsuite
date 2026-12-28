/** The ticket type's own fields in the details panel. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { DeskConversation } from '@/hooks/queries/use-desk-queries';

const env = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock('@/lib/router', () => ({ Link: ({ children }: { children: string }) => <span>{children}</span> }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }) }));
vi.mock('@/components/team/member-select', () => ({ MemberSelect: () => null }));
vi.mock('./impact-urgency-fields', () => ({ ImpactUrgencyFields: () => null }));
vi.mock('@/hooks/queries/use-desk-queries', () => ({
  DESK_PRIORITIES: ['urgent', 'high', 'medium', 'low'],
  useUpdateDeskConversationAttributes: () => ({ mutate: env.mutate }),
  useDeskAttributeOptions: () => ({
    data: { ticketTypes: [], teams: [], tags: [], fields: [{ id: 'f1', name: 'Needed by', slug: 'needed_by', fieldType: 'date', ticketTypeId: null }] },
  }),
}));

import { TicketFields } from './ticket-fields';

function show(value: string) {
  const conversation = { id: 'dconv_1', customFields: { needed_by: value } } as unknown as DeskConversation;
  return render(
    <I18nProvider initialLanguage="en">
      <TicketFields conversation={conversation} />
    </I18nProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

describe('a date field', () => {
  it('reads as a date and is edited as the date input wants it', () => {
    const { container } = show('2026-12-27T00:00:00.000Z');
    expect(screen.getByText('Dec 27, 2026')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Needed by' }));
    expect(container.querySelector('input[type="date"]')).toHaveValue('2026-12-27');
  });

  it('shows a value that is no date as it is', () => {
    show('next week');
    expect(screen.getByText('next week')).toBeInTheDocument();
  });
});
