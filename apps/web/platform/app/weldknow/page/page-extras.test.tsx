/** What a page shows around its text. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { question } from '../test/fixtures';

const env = vi.hoisted(() => ({ favorites: [] as { pageId: string }[], add: vi.fn(), remove: vi.fn(), questions: [] as unknown[] }));

vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@/hooks/queries/use-know-assistant-queries', () => ({ useKnowQuestions: () => ({ data: env.questions }) }));
vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  useKnowledgeFavorites: () => ({ data: { data: env.favorites } }),
  useAddKnowledgeFavorite: () => ({ mutate: env.add, isPending: false }),
  useRemoveKnowledgeFavorite: () => ({ mutate: env.remove, isPending: false }),
}));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => {
  const members = [{ userId: 'u2', name: 'Mira' }];
  return { useAskableMembers: () => members };
});
vi.mock('@/app/weldchat/components/emoji-picker', () => ({
  EmojiPicker: ({ onSelect }: { onSelect: (emoji: string) => void }) => (
    <button type="button" onClick={() => onSelect('🪵')}>
      oak
    </button>
  ),
}));

import type { KnowledgePage, KnowledgePageTreeNode, KnowledgeSpace } from '@/hooks/queries/use-knowledge-queries';
import { PageByline, PageIcon, PageQuestion, PageStar, SubPages } from './page-extras';

beforeEach(() => {
  env.favorites = [];
  env.questions = [];
  env.add.mockReset();
  env.remove.mockReset();
});

describe('PageIcon', () => {
  it('adds, changes and removes the icon', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<PageIcon icon="" canEdit onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Add an icon' }));
    await user.click(screen.getByRole('button', { name: 'oak' }));
    expect(onChange).toHaveBeenLastCalledWith('🪵');
    rerender(<PageIcon icon="🪵" canEdit onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Change the icon' }));
    await user.click(screen.getByRole('button', { name: 'Remove the icon' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('is only a picture for someone who may read', () => {
    render(<PageIcon icon="🪵" canEdit={false} onChange={vi.fn()} />);
    expect(screen.getByText('🪵')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('around the text', () => {
  it('says where the page lives and who changed it', () => {
    const page = { updatedAt: '2025-03-08T09:00:00Z', lastEditedBy: 'u2' } as KnowledgePage;
    render(<PageByline page={page} space={{ kind: 'team', name: 'Workshop' } as KnowledgeSpace} />);
    expect(screen.getByText('Workshop · Changed on March 8, 2025 by Mira')).toBeInTheDocument();
  });

  it('stars the page, and takes the star off', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<PageStar pageId="p1" />);
    await user.click(screen.getByRole('button', { pressed: false }));
    expect(env.add).toHaveBeenCalledWith('p1', expect.anything());
    env.favorites = [{ pageId: 'p1' }];
    rerender(<PageStar pageId="p1" />);
    await user.click(screen.getByRole('button', { pressed: true }));
    expect(env.remove).toHaveBeenCalledWith('p1', expect.anything());
  });

  it('shows the question about this page and no other', () => {
    env.questions = [question()];
    const { rerender } = render(<PageQuestion pageId="p2" />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    rerender(<PageQuestion pageId="p1" />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/weldknow/questions?question=q1');
  });

  it('lists the pages right under this one in their order', () => {
    const node = (id: string, parentId: string | null, position: number) => ({ id, parentId, position, title: id, icon: null }) as KnowledgePageTreeNode;
    render(<SubPages pageId="p1" nodes={[node('b', 'p1', 2), node('a', 'p1', 1), node('c', 'b', 1), node('p1', null, 1)]} />);
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['a', 'b']);
  });
});
