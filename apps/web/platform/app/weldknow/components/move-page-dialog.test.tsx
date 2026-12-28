import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';

const page = (id: string, title: string, parentId: string | null = null) => ({ id, title, parentId, spaceId: 'space_1', position: 0 });

vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  useKnowledgeSpaces: () => ({ data: { data: [{ id: 'space_1', name: 'Team', kind: 'team', canWrite: true }] } }),
  useKnowledgePageTree: () => ({
    data: { data: [page('a', 'Sales'), page('b', 'Notes', 'a'), page('c', 'Notes'), page('me', 'Moving'), page('child', 'Under it', 'me')] },
  }),
  useMoveKnowledgePage: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

import { MovePageDialog } from './move-page-dialog';

describe('the pages to move under', () => {
  it('are indented as in the menu, without the page itself and what is under it', async () => {
    render(<I18nProvider><MovePageDialog pageId="me" open onOpenChange={vi.fn()} /></I18nProvider>);
    // By keyboard: jsdom lacks the pointer capture a click on the select needs.
    Element.prototype.scrollIntoView = vi.fn();
    fireEvent.keyDown(screen.getAllByRole('combobox')[1], { key: 'Enter' });

    const options = await screen.findAllByRole('option');
    expect(options.slice(1).map((option) => [option.textContent, option.style.paddingLeft])).toEqual(
      expect.arrayContaining([['Sales', '0.5rem'], ['Notes', '1.5rem'], ['Notes', '0.5rem']]),
    );
    expect(options).toHaveLength(4);
  });
});
