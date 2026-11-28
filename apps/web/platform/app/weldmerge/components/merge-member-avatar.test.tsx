import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const state = vi.hoisted(() => ({
  resolve: vi.fn(),
  members: new Map<string, { userId: string; name: string; picture: string | null }>(),
}));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: state.resolve }));
vi.mock('../lib/use-members', () => ({
  useMergeMembers: () => ({ members: [...state.members.values()], memberById: state.members, currentUserId: null }),
}));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: {}, format: (s: string) => s }) }));
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children, title }: { children: ReactNode; title?: string }) => (
    <div data-testid="avatar" title={title}>
      {children}
    </div>
  ),
  AvatarImage: ({ src, alt }: { src: string; alt?: string }) => <img src={src} alt={alt ?? ''} />,
  AvatarFallback: ({ children }: { children: ReactNode }) => <span data-testid="fallback">{children}</span>,
}));

import { MergeMemberAvatar } from './primitives';

beforeEach(() => {
  state.resolve.mockReset();
  state.members.clear();
});

describe('MergeMemberAvatar', () => {
  it("shows an assignee's member picture and names them", () => {
    state.members.set('user_ada', { userId: 'user_ada', name: 'Ada Lovelace', picture: 'https://cdn.test/old.png' });
    state.resolve.mockReturnValue('https://cdn.test/ada.png');
    render(<MergeMemberAvatar userId="user_ada" />);

    expect(state.resolve).toHaveBeenCalledWith('user_ada', 'https://cdn.test/old.png', undefined);
    expect(screen.getByRole('img', { name: 'Ada Lovelace' })).toHaveAttribute('src', 'https://cdn.test/ada.png');
    expect(screen.getByTestId('avatar')).toHaveAttribute('title', 'Ada Lovelace');
  });

  it('shows the user id for someone who left the workspace', () => {
    state.resolve.mockReturnValue(undefined);
    render(<MergeMemberAvatar userId="user_gone" />);
    expect(screen.getByTestId('avatar')).toHaveAttribute('title', 'user_gone');
    expect(screen.getByTestId('fallback')).toHaveTextContent('U');
  });

  it('renders nothing without an assignee', () => {
    const { container } = render(<MergeMemberAvatar userId={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
