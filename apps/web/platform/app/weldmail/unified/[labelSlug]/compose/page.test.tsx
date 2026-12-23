import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import UnifiedComposePage from './page';

let accounts: { data?: { data: { id: string; email: string; displayName: string | null }[] }; isPending: boolean };

vi.mock('@/hooks/queries/use-mail-queries', () => ({ useMailAccounts: () => accounts }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ labelSlug: 'inbox' }) }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en }) }));
vi.mock('../../../skeletons', () => ({ MailComposeSkeleton: () => <div data-testid="skeleton" /> }));
vi.mock('../../../[accountId]/[labelSlug]/compose/page', () => ({
  default: ({ accountId, returnUrl }: { accountId: string; returnUrl: string }) => (
    <div data-testid="compose">{`${accountId} ${returnUrl}`}</div>
  ),
}));
// Radix Select doesn't open in jsdom: each option is a button instead.
vi.mock('@weldsuite/ui/components/select', async () => {
  const { createContext, useContext } = await import('react');
  const Pick = createContext<(value: string) => void>(() => {});
  type Props = { children?: ReactNode };
  return {
    Select: ({ children, onValueChange }: Props & { onValueChange: (v: string) => void }) => (
      <Pick.Provider value={onValueChange}>{children}</Pick.Provider>
    ),
    SelectTrigger: ({ children }: Props) => <div>{children}</div>,
    SelectValue: () => null,
    SelectContent: ({ children }: Props) => <div>{children}</div>,
    SelectItem: ({ children, value }: Props & { value: string }) => {
      const pick = useContext(Pick);
      return (
        <button type="button" onClick={() => pick(value)}>
          {children}
        </button>
      );
    },
  };
});

const mailbox = (id: string) => ({ id, email: `${id}@acme.test`, displayName: null });

describe('UnifiedComposePage', () => {
  beforeEach(() => {
    accounts = { data: undefined, isPending: true };
  });

  it('shows the skeleton until the mailboxes are in', () => {
    render(<UnifiedComposePage />);
    expect(screen.getByTestId('skeleton')).toBeTruthy();
  });

  it('opens compose right away with one mailbox', () => {
    accounts = { data: { data: [mailbox('a1')] }, isPending: false };
    render(<UnifiedComposePage />);
    expect(screen.getByTestId('compose').textContent).toBe('a1 /weldmail/unified/inbox');
  });

  it('asks which mailbox to use with several, then opens compose for it', () => {
    accounts = { data: { data: [mailbox('a1'), mailbox('a2')] }, isPending: false };
    render(<UnifiedComposePage />);
    expect(screen.queryByTestId('compose')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'a2@acme.test' }));
    expect(screen.getByTestId('compose').textContent).toBe('a2 /weldmail/unified/inbox');
  });
});
