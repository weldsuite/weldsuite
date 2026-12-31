import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isValidElement } from 'react';
import { fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

let granted: string[] = [];
let pathname = '/weldknow';
let tree: { id: string; spaceId: string; parentId: string | null; title: string }[] = [];
let waiting: { id: string }[] = [];
const push = vi.fn();
const deletePage = vi.fn().mockResolvedValue({});

vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => granted.includes(key) }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en, language: 'en' }) }));
vi.mock('@/lib/router', () => ({ usePathname: () => pathname, useRouter: () => ({ push }) }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/hooks/queries/use-knowledge-queries', () => {
  const query = () => ({ data: { data: [] }, isLoading: false });
  const mutation = () => ({ mutateAsync: vi.fn(), isPending: false });
  return {
    useKnowledgeSpaces: query,
    useKnowledgePageTree: () => ({ data: { data: tree }, isLoading: false }),
    useKnowledgeFavorites: query,
    useAddKnowledgeFavorite: mutation,
    useCreateKnowledgePage: mutation,
    useDeleteKnowledgePage: () => ({ mutateAsync: deletePage, isPending: false }),
    useDeleteKnowledgeSpace: mutation,
    useLeaveKnowledgeSpace: mutation,
    useRemoveKnowledgeFavorite: mutation,
  };
});
vi.mock('@/hooks/queries/use-know-assistant-queries', () => ({ useKnowQuestions: () => ({ data: waiting }) }));
vi.mock('../components/create-space-dialog', () => ({ CreateSpaceDialog: () => null }));
vi.mock('../components/move-page-dialog', () => ({ MovePageDialog: () => null }));
vi.mock('../components/rename-page-dialog', () => ({ RenamePageDialog: () => null }));
vi.mock('../components/space-members-dialog', () => ({ SpaceMembersDialog: () => null }));

import type { KnowledgeSpaceTreeProps } from '../components/knowledge-space-tree';
import { useWeldknowSidebarItems } from './use-weldknow-sidebar-items';

const trashLink = () =>
  renderHook(() => useWeldknowSidebarItems(true))
    .result.current.menuGroups.flatMap((group) => group.items)
    .find((item) => item.href === '/weldknow/trash');

describe('WeldKnow sidebar: the trash', () => {
  beforeEach(() => {
    granted = ['knowledge:read', 'knowledge:update'];
    pathname = '/weldknow';
  });

  it('links to the trash for someone who may restore pages', () => {
    expect(trashLink()).toMatchObject({ title: en.weldknow.sidebar.trash, isActive: false });
  });

  it('marks the link on the trash page', () => {
    pathname = '/weldknow/trash';
    expect(trashLink()?.isActive).toBe(true);
  });

  it('has no trash link for someone who can only read', () => {
    granted = ['knowledge:read'];
    expect(trashLink()).toBeUndefined();
  });
});

describe('WeldKnow sidebar: the assistant', () => {
  const items = () => renderHook(() => useWeldknowSidebarItems(true)).result.current.menuGroups[0]!.items;

  it('opens with Today, the questions and what was done', () => {
    pathname = '/weldknow';
    expect(items().map((item) => item.href)).toEqual(['/weldknow', '/weldknow/questions', '/weldknow/done']);
    expect(items()[0]).toMatchObject({ title: 'Today', isActive: true });
    expect(items()[1]).not.toHaveProperty('badge');
  });

  it('counts the questions that wait', () => {
    waiting = [{ id: 'q1' }, { id: 'q2' }];
    expect(items()[1]).toMatchObject({ badge: '2', badgeLabel: '2 questions wait for you' });
    waiting = [];
  });

  it('offers to bring in pages to someone who may write them', () => {
    const importLink = () =>
      renderHook(() => useWeldknowSidebarItems(true))
        .result.current.menuGroups.flatMap((group) => group.items)
        .find((item) => item.href === '/weldknow/import');
    granted = ['knowledge:read'];
    expect(importLink()).toBeUndefined();
    granted = ['knowledge:read', 'knowledge:create'];
    expect(importLink()).toBeDefined();
  });
});

describe('WeldKnow sidebar: Analytics', () => {
  const link = () =>
    renderHook(() => useWeldknowSidebarItems(true))
      .result.current.menuGroups.flatMap((group) => group.items)
      .find((item) => item.href === '/weldknow/analytics');

  it('asks for the permission to read the numbers, and is marked on its own page', () => {
    granted = ['knowledge:read'];
    pathname = '/weldknow';
    expect(link()).toMatchObject({ title: 'Analytics', permission: 'weldknow:analytics:read', isActive: false });
    pathname = '/weldknow/analytics';
    expect(link()?.isActive).toBe(true);
  });
});

describe('WeldKnow sidebar: deleting a page', () => {
  /** Asks to delete `pageId` in the tree and confirms. */
  function Sidebar({ pageId }: Readonly<{ pageId: string }>) {
    const { menuGroups, dialogs } = useWeldknowSidebarItems(true);
    const trees = menuGroups.map((group) => group.customContent).filter(isValidElement<KnowledgeSpaceTreeProps>);
    return (
      <>
        <button type="button" onClick={() => trees.find((node) => node.props.onDeletePage)?.props.onDeletePage(pageId)}>
          ask
        </button>
        {dialogs}
      </>
    );
  }

  const deleteFromSidebar = async (pageId: string) => {
    render(<Sidebar pageId={pageId} />);
    fireEvent.click(screen.getByText('ask'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: en.common.actions.delete }));
    await waitFor(() => expect(deletePage).toHaveBeenCalledWith(pageId));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    granted = ['knowledge:read', 'knowledge:update', 'knowledge:delete'];
    pathname = '/weldknow/page/child';
    tree = [
      { id: 'top', spaceId: 'ks_1', parentId: null, title: 'Top' },
      { id: 'child', spaceId: 'ks_1', parentId: 'top', title: 'Child' },
      { id: 'other', spaceId: 'ks_1', parentId: null, title: 'Other' },
    ];
  });

  it('leaves an open page that goes to the trash with the page above it', async () => {
    await deleteFromSidebar('top');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/weldknow'));
  });

  it('stays on a page that is not part of what was deleted', async () => {
    await deleteFromSidebar('other');
    expect(push).not.toHaveBeenCalled();
  });
});
