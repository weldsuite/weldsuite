import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: (_id: unknown, picture?: string | null) => picture ?? undefined }));

import { AgentIcon } from './agent-icon';
import { AuthorAvatar } from './author-avatar';

/** The prompt in Lucide's Terminal icon. */
const TERMINAL = 'svg path[d="m4 17 6-6-6-6"]';

describe('AgentIcon', () => {
  it('draws the icon a name stands for, never the name itself', async () => {
    const { container } = render(<AgentIcon icon="Terminal" className="size-3" />);
    await vi.waitFor(() => expect(container.querySelector(TERMINAL)).toBeInTheDocument());
    expect(container).toHaveTextContent('');
  });

  it('shows an emoji and a picture as they are', () => {
    const { container, rerender } = render(<AgentIcon icon="🧾" />);
    expect(container).toHaveTextContent('🧾');
    rerender(<AgentIcon icon="https://cdn.test/agent.png" />);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/agent.png');
  });

  it("draws the Claude logo of a connected agent, not its name", () => {
    const { container } = render(<AgentIcon icon="Claude" className="size-3" />);
    expect(container.querySelector('svg path[d^="m4.7144 15.9555"]')).toBeInTheDocument();
    expect(container.querySelector('svg')).toHaveClass('size-3');
    expect(container).toHaveTextContent('');
  });

  it('is a robot without an icon, or with one nobody knows', () => {
    const { container, rerender } = render(<AgentIcon icon={null} />);
    expect(container.querySelector('svg.lucide-bot')).toBeInTheDocument();
    rerender(<AgentIcon icon="Not an icon" />);
    expect(container.querySelector('svg.lucide-bot')).toBeInTheDocument();
    expect(container).toHaveTextContent('');
  });
});

describe('AuthorAvatar', () => {
  it("draws an agent's icon and a person's initials", async () => {
    const { container, rerender } = render(<AuthorAvatar author={{ authorId: 'agt_1', authorName: 'Claude Code', authorAvatar: 'Terminal' }} />);
    await vi.waitFor(() => expect(container.querySelector(TERMINAL)).toBeInTheDocument());
    rerender(<AuthorAvatar author={{ authorId: 'user_1', authorName: 'Ada Lovelace', authorAvatar: null }} />);
    expect(screen.getByText('AL')).toBeInTheDocument();
  });
});
