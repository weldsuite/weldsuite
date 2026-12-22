import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

let granted: string[] = [];
let pathname = '/weldknow';

vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => granted.includes(key) }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en, language: 'en' }) }));
vi.mock('@/lib/router', () => ({ usePathname: () => pathname, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/hooks/queries/use-knowledge-queries', () => {
  const query = () => ({ data: { data: [] }, isLoading: false });
  const mutation = () => ({ mutateAsync: vi.fn(), isPending: false });
  return {
    useKnowledgeSpaces: query,
    useKnowledgePageTree: query,
    useKnowledgeFavorites: query,
    useAddKnowledgeFavorite: mutation,
    useCreateKnowledgePage: mutation,
    useDeleteKnowledgePage: mutation,
    useDeleteKnowledgeSpace: mutation,
    useLeaveKnowledgeSpace: mutation,
    useRemoveKnowledgeFavorite: mutation,
  };
});
vi.mock('../components/create-space-dialog', () => ({ CreateSpaceDialog: () => null }));
vi.mock('../components/move-page-dialog', () => ({ MovePageDialog: () => null }));
vi.mock('../components/rename-page-dialog', () => ({ RenamePageDialog: () => null }));
vi.mock('../components/space-members-dialog', () => ({ SpaceMembersDialog: () => null }));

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
