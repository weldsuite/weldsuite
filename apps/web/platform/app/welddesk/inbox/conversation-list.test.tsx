import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const env = vi.hoisted(() => ({ refetch: vi.fn() }));
vi.mock('./desk-status-menu', () => ({ DeskStatusMenu: () => null }));
vi.mock('@/hooks/queries/use-desk-queries', () => ({
  DESK_PRIORITIES: [],
  useDeskAttributeOptions: () => ({ data: undefined }),
  useDeskConversations: () => ({ data: undefined, isLoading: false, isError: true, refetch: env.refetch, hasNextPage: false }),
}));

import { ConversationList } from './conversation-list';

it('offers to load the conversations again when that failed', () => {
  const change = vi.fn();
  render(
    <I18nProvider initialLanguage="en">
      <ConversationList
        filters={{}}
        state="open"
        onStateChange={change}
        sort="newest"
        onSortChange={change}
        assigneeFilter="all"
        onAssigneeFilterChange={change}
        ticketFilters={{}}
        onTicketFiltersChange={change}
        onSearchChange={change}
        search=""
        hrefOf={(id) => id}
        onSelect={change}
      />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(env.refetch).toHaveBeenCalledOnce();
});
