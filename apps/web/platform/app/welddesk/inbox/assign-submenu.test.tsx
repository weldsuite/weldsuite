/**
 * Assign in the Actions menu: who has the conversation on the trigger, "Assign
 * to me" first unless the agent has it, the team with a check at the one who
 * has it, and "Unassign" only once someone has it.
 */

import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { DeskConversation } from '@/hooks/queries/use-desk-queries';

const manage = vi.hoisted(() => ({ mutateAsync: vi.fn(async () => undefined), isPending: false }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'user_me' } }) }));
vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@/hooks/queries/use-desk-queries', () => ({ useManageDeskConversation: () => manage }));
vi.mock('@/hooks/queries/use-desk-workspace-members', () => ({
  useDeskWorkspaceMembers: () => ({
    data: [
      { userId: 'user_ann', name: 'Ann Smit' },
      { userId: 'user_bob', name: 'Bob de Boer' },
    ],
  }),
}));
// Plain elements stand in for the Radix menu, which needs a real layout to open a submenu.
vi.mock('@weldsuite/ui/components/dropdown-menu', () => ({
  DropdownMenuSub: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuSubTrigger: ({ children }: { children: ReactNode }) => <div data-testid="trigger">{children}</div>,
  DropdownMenuPortal: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuSubContent: ({ children }: { children: ReactNode }) => <div role="menu">{children}</div>,
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuItem: ({ children, onSelect, disabled }: { children: ReactNode; onSelect?: () => void; disabled?: boolean }) => (
    <button type="button" role="menuitem" onClick={onSelect} disabled={disabled}>
      {children}
    </button>
  ),
}));

import { AssignSubmenu } from './assign-submenu';

const th = en.deskInbox2.header;

function conversation(overrides: Partial<DeskConversation> = {}): DeskConversation {
  return { id: 'dconv_1', title: 'Order question', state: 'open', assigneeId: null, ...overrides } as DeskConversation;
}

afterEach(() => {
  cleanup();
  manage.mutateAsync.mockClear();
  toast.success.mockClear();
});

describe('AssignSubmenu', () => {
  it('assigns the conversation to the agent with Assign to me, the first item', () => {
    render(<AssignSubmenu conversation={conversation()} />);

    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items[0]).toHaveTextContent(th.assignToMe);
    fireEvent.click(items[0]!);
    expect(manage.mutateAsync).toHaveBeenCalledWith({ id: 'dconv_1', data: { action: 'assign', assigneeId: 'user_me' } });
  });

  it('assigns a teammate, and has no Unassign while nobody has it', () => {
    render(<AssignSubmenu conversation={conversation()} />);

    fireEvent.click(screen.getByRole('menuitem', { name: /Bob de Boer/ }));
    expect(manage.mutateAsync).toHaveBeenCalledWith({ id: 'dconv_1', data: { action: 'assign', assigneeId: 'user_bob' } });
    expect(screen.queryByRole('menuitem', { name: th.assignUnassign })).toBeNull();
  });

  it('names the assignee on the trigger, and unassigns', async () => {
    render(<AssignSubmenu conversation={conversation({ assigneeId: 'user_ann' })} />);

    expect(screen.getByTestId('trigger')).toHaveTextContent(`${th.assign}Ann Smit`);
    fireEvent.click(screen.getByRole('menuitem', { name: th.assignUnassign }));
    expect(manage.mutateAsync).toHaveBeenCalledWith({ id: 'dconv_1', data: { action: 'assign', assigneeId: null } });
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith(th.assignSuccess));
  });

  it('has no Assign to me when the agent already has the conversation', () => {
    render(<AssignSubmenu conversation={conversation({ assigneeId: 'user_me' })} />);

    expect(screen.queryByRole('menuitem', { name: th.assignToMe })).toBeNull();
  });
});
