import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { DeskConversation } from '@/hooks/queries/use-desk-queries';
import { CustomerPanel } from './customer-panel';

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => false }) }));
vi.mock('@/components/objects/person/use-person-data', () => ({
  usePeopleByEmails: () => ({ data: undefined, isSuccess: false, isFetching: false, isError: false, isLoading: false }),
  useEnsurePersonForEmail: () => ({ mutate: vi.fn(), isError: false, error: null }),
}));
vi.mock('@/components/objects/person/person-panel', () => ({
  PersonPanel: (props: { id: string }) => <span>person-panel {props.id}</span>,
}));

const conversation = { id: 'dconv_1', contactId: 'per_1', name: 'Visitor', messages: [] } as unknown as DeskConversation;

afterEach(cleanup);

describe('CustomerPanel', () => {
  // The pane decides by its own width; a window-width rule here once hid the panel below 1280px
  // while its toggle said it was open.
  it('never hides itself by the window width', () => {
    render(<CustomerPanel conversation={conversation} members={[]} onClose={vi.fn()} />);
    const panel = screen.getByTestId('desk-inbox-customer-panel');
    expect(screen.getByText('person-panel per_1')).toBeTruthy();
    expect(panel.className).not.toMatch(/(^|\s)hidden(\s|$)/);
    expect(panel.className).not.toMatch(/(^|\s)(sm|md|lg|xl|2xl):/);
    expect(panel.dataset.overlay).toBeUndefined();
  });

  it('lies over the thread when the pane is too narrow to share', () => {
    render(<CustomerPanel conversation={conversation} members={[]} onClose={vi.fn()} overlay />);
    const panel = screen.getByTestId('desk-inbox-customer-panel');
    expect(panel.dataset.overlay).toBe('true');
    expect(panel.className).toContain('absolute');
  });
});
