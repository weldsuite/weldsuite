import * as React from 'react';
import { BarChart3, CheckCheck, CircleHelp, FileText, FileUp, Folder, Home, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { isApiError } from '@weldsuite/api-client';
import { useCan } from '@weldsuite/permissions/react';
import { useCreateIntent } from '@/hooks/use-create-intent';
import type { MenuGroupProps, MenuItemProps } from '@/components/app-sidebar-layout';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useKnowQuestions } from '@/hooks/queries/use-know-assistant-queries';
import { getLocale, getTranslations } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { usePathname, useRouter } from '@/lib/router';
import {
  useAddKnowledgeFavorite,
  useCreateKnowledgePage,
  useDeleteKnowledgePage,
  useDeleteKnowledgeSpace,
  useKnowledgeFavorites,
  useKnowledgePageTree,
  useKnowledgeSpaces,
  useLeaveKnowledgeSpace,
  useRemoveKnowledgeFavorite,
  type KnowledgeSpace,
} from '@/hooks/queries/use-knowledge-queries';
import { CreateSpaceDialog } from '../components/create-space-dialog';
import { MovePageDialog } from '../components/move-page-dialog';
import { RenamePageDialog } from '../components/rename-page-dialog';
import { SpaceMembersDialog } from '../components/space-members-dialog';
import {
  KnowledgeSpaceTree,
  buildKnowledgeTree,
  type KnowledgeTreeNode,
} from '../components/knowledge-space-tree';

function toggleInSet(prev: Set<string>, id: string): Set<string> {
  const next = new Set(prev);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Sidebar icon slot for a page's emoji, falling back to the generic page icon. */
function pageIcon(emoji: string | null | undefined): MenuItemProps['icon'] {
  if (!emoji) return FileText;
  const EmojiIcon = ({ className }: { className?: string }) => (
    <span className={`${className ?? ''} flex items-center justify-center text-sm leading-none`}>{emoji}</span>
  );
  return EmojiIcon;
}

/** A space's pages in reading order (each page followed by its sub-pages). */
function flattenTree(nodes: KnowledgeTreeNode[]): KnowledgeTreeNode[] {
  return nodes.flatMap((node) => [node, ...flattenTree(node.children)]);
}

/**
 * WeldKnow entries for the shared module sidebar: what the assistant has for
 * the person (Today, their questions, what was done), then Favorites, Private (the
 * caller's personal space) and Teamspaces (the ones they joined). Page trees
 * are rendered as custom content so they can nest arbitrarily deep.
 */
export function useWeldknowSidebarItems(isActive: boolean): {
  menuGroups: MenuGroupProps[];
  dialogs: React.ReactNode;
} {
  const { t: tAll } = useI18n();
  const t = getTranslations('weldknow');
  const router = useRouter();
  const pathname = usePathname();
  const canCreate = useCan('knowledge:create');
  const canDelete = useCan('knowledge:delete');
  const canUpdate = useCan('knowledge:update');
  const canRead = useCan('knowledge:read');
  const enabled = isActive && canRead;

  const { data: spacesData, isLoading: spacesLoading, isError: spacesFailed, refetch: refetchSpaces } = useKnowledgeSpaces(enabled);
  const { data: treeData, isLoading: treeLoading, isError: treeFailed, refetch: refetchTree } = useKnowledgePageTree(undefined, enabled);
  const { data: favoritesData } = useKnowledgeFavorites(enabled);
  const waiting = useKnowQuestions({ enabled }).data?.length ?? 0;

  // Spaces are expanded by default; we track the ones the user collapsed.
  const [collapsedSpaces, setCollapsedSpaces] = React.useState<Set<string>>(new Set());
  const [expandedPages, setExpandedPages] = React.useState<Set<string>>(new Set());
  const [showCreateSpace, setShowCreateSpace] = React.useState(false);
  const [editingSpace, setEditingSpace] = React.useState<KnowledgeSpace | null>(null);
  const [movingPageId, setMovingPageId] = React.useState<string | null>(null);
  const [renamingPage, setRenamingPage] = React.useState<{ id: string; title: string } | null>(null);
  const [deletingSpace, setDeletingSpace] = React.useState<KnowledgeSpace | null>(null);
  const [membersSpaceId, setMembersSpaceId] = React.useState<string | null>(null);
  const [leavingSpace, setLeavingSpace] = React.useState<KnowledgeSpace | null>(null);
  const [deletingPageId, setDeletingPageId] = React.useState<string | null>(null);

  const createPage = useCreateKnowledgePage();
  const deletePage = useDeleteKnowledgePage();
  const deleteSpace = useDeleteKnowledgeSpace();
  const leaveSpace = useLeaveKnowledgeSpace();
  const addFavorite = useAddKnowledgeFavorite();
  const removeFavorite = useRemoveKnowledgeFavorite();

  const allSpaces = React.useMemo(() => spacesData?.data ?? [], [spacesData]);
  const personalSpaces = React.useMemo(() => allSpaces.filter((s) => s.kind === 'personal'), [allSpaces]);
  // The sidebar lists joined teamspaces only.
  const spaces = React.useMemo(() => allSpaces.filter((s) => s.kind === 'team' && s.isMember), [allSpaces]);
  const allNodes = React.useMemo(() => treeData?.data ?? [], [treeData]);
  const favorites = React.useMemo(() => favoritesData?.data ?? [], [favoritesData]);
  const favoritePageIds = React.useMemo(() => new Set(favorites.map((f) => f.pageId)), [favorites]);

  const treesBySpace = React.useMemo(() => {
    const map = new Map<string, KnowledgeTreeNode[]>();
    for (const space of allSpaces) {
      map.set(space.id, buildKnowledgeTree(allNodes.filter((n) => n.spaceId === space.id)));
    }
    return map;
  }, [allSpaces, allNodes]);

  const activePageId = React.useMemo(() => {
    const match = pathname?.match(/\/weldknow\/page\/([^/]+)/);
    return match?.[1] ?? null;
  }, [pathname]);

  // Reveal the active page: expand its space and every ancestor page.
  React.useEffect(() => {
    if (!activePageId || allNodes.length === 0) return;
    const byId = new Map(allNodes.map((n) => [n.id, n]));
    const active = byId.get(activePageId);
    if (!active) return;
    const ancestors: string[] = [];
    let parentId = active.parentId;
    while (parentId && byId.has(parentId) && !ancestors.includes(parentId)) {
      ancestors.push(parentId);
      parentId = byId.get(parentId)!.parentId;
    }
    if (ancestors.length > 0) {
      setExpandedPages((prev) => (ancestors.every((id) => prev.has(id)) ? prev : new Set([...prev, ...ancestors])));
    }
    setCollapsedSpaces((prev) => {
      if (!prev.has(active.spaceId)) return prev;
      const next = new Set(prev);
      next.delete(active.spaceId);
      return next;
    });
  }, [activePageId, allNodes]);

  const expandedSpaces = React.useMemo(
    () => new Set(spaces.filter((s) => !collapsedSpaces.has(s.id)).map((s) => s.id)),
    [spaces, collapsedSpaces],
  );

  const handleCreatePage = React.useCallback(
    async (spaceId: string, parentId: string | null) => {
      try {
        const result = await createPage.mutateAsync({ spaceId, parentId });
        if (parentId) setExpandedPages((prev) => new Set(prev).add(parentId));
        setCollapsedSpaces((prev) => {
          const next = new Set(prev);
          next.delete(spaceId);
          return next;
        });
        router.push(`/weldknow/page/${result.data.id}`);
      } catch {
        toast.error(t.page.createError);
      }
    },
    [createPage, router, t],
  );

  // `?new=1` starts a page in the private space (or the first joined teamspace).
  const newPageSpaceId = (personalSpaces[0] ?? spaces[0])?.id;
  useCreateIntent(() => {
    if (newPageSpaceId) void handleCreatePage(newPageSpaceId, null);
  }, {
    ready: isActive && canCreate && !spacesLoading && !!newPageSpaceId,
  });

  const handleToggleFavorite = React.useCallback(
    async (pageId: string, isFavorite: boolean) => {
      try {
        if (isFavorite) {
          await removeFavorite.mutateAsync(pageId);
          toast.success(t.page.unfavoriteSuccess);
        } else {
          await addFavorite.mutateAsync(pageId);
          toast.success(t.page.favoriteSuccess);
        }
      } catch {
        toast.error(t.page.favoriteError);
      }
    },
    [addFavorite, removeFavorite, t],
  );

  const loadFailed = (spacesFailed && !spacesData) || (treeFailed && !treeData);
  const retryLoad = React.useCallback(() => {
    void refetchSpaces();
    void refetchTree();
  }, [refetchSpaces, refetchTree]);

  /** Whether the open page is `pageId` or somewhere below it: it goes to the trash along with it. */
  const isOpenPageUnder = React.useCallback(
    (pageId: string) => {
      const parentOf = new Map(allNodes.map((n) => [n.id, n.parentId]));
      const seen = new Set<string>();
      let id = activePageId;
      while (id && !seen.has(id)) {
        if (id === pageId) return true;
        seen.add(id);
        id = parentOf.get(id) ?? null;
      }
      return false;
    },
    [allNodes, activePageId],
  );
  const activeSpaceId = allNodes.find((n) => n.id === activePageId)?.spaceId;

  const handleDeletePage = React.useCallback(async () => {
    if (!deletingPageId) return;
    const leave = isOpenPageUnder(deletingPageId);
    try {
      await deletePage.mutateAsync(deletingPageId);
      toast.success(t.page.deleteSuccess);
      if (leave) router.push('/weldknow');
    } catch {
      toast.error(t.page.deleteError);
    } finally {
      setDeletingPageId(null);
    }
  }, [deletingPageId, deletePage, t, isOpenPageUnder, router]);

  const handleDeleteSpace = React.useCallback(async () => {
    if (!deletingSpace) return;
    const leave = activeSpaceId === deletingSpace.id;
    try {
      await deleteSpace.mutateAsync(deletingSpace.id);
      toast.success(t.space.deleteSuccess);
      if (leave) router.push('/weldknow');
    } catch {
      toast.error(t.space.deleteError);
    } finally {
      setDeletingSpace(null);
    }
  }, [deletingSpace, deleteSpace, t, activeSpaceId, router]);

  const handleLeaveSpace = React.useCallback(async () => {
    if (!leavingSpace) return;
    try {
      await leaveSpace.mutateAsync(leavingSpace.id);
      toast.success(t.teamspaces.leaveSuccess);
    } catch (err) {
      toast.error(isApiError(err) && err.status === 409 ? t.members.lastOwner : t.teamspaces.leaveError);
    } finally {
      setLeavingSpace(null);
    }
  }, [leavingSpace, leaveSpace, t]);

  const toggleSpace = React.useCallback((id: string) => setCollapsedSpaces((prev) => toggleInSet(prev, id)), []);
  const togglePage = React.useCallback((id: string) => setExpandedPages((prev) => toggleInSet(prev, id)), []);
  const openCreateSpace = React.useCallback(() => setShowCreateSpace(true), []);

  const menuGroups = React.useMemo<MenuGroupProps[]>(() => {
    if (!isActive) return [];

    const menu = tAll.weldknowAssistant.menu;
    const groups: MenuGroupProps[] = [
      {
        group: '',
        items: [
          { title: menu.today, href: '/weldknow', icon: Home, isActive: pathname === '/weldknow' },
          {
            title: menu.questions,
            href: '/weldknow/questions',
            icon: CircleHelp,
            isActive: pathname === '/weldknow/questions',
            ...(waiting > 0 ? { badge: waiting > 99 ? '99+' : String(waiting), badgeLabel: plural(waiting, menu.waiting, getLocale()) } : {}),
          },
          { title: menu.done, href: '/weldknow/done', icon: CheckCheck, isActive: pathname === '/weldknow/done' },
        ],
      },
    ];

    if (favorites.length > 0) {
      groups.push({
        group: t.sidebar.favorites,
        items: favorites.map((fav) => ({
          title: fav.title || t.sidebar.untitled,
          href: `/weldknow/page/${fav.pageId}`,
          icon: pageIcon(fav.icon),
          // Favorites duplicate tree rows; only the tree row shows as active.
          isActive: false,
        })),
      });
    }

    const treeProps = {
      treesBySpace,
      isLoading: spacesLoading || treeLoading,
      onRetryLoad: loadFailed ? retryLoad : undefined,
      activePageId,
      favoritePageIds,
      expandedSpaces,
      expandedPages,
      canCreate,
      canDelete,
      onToggleSpace: toggleSpace,
      onTogglePage: togglePage,
      onCreateSpace: openCreateSpace,
      onCreatePage: handleCreatePage,
      onEditSpace: setEditingSpace,
      onShowMembers: (space: KnowledgeSpace) => setMembersSpaceId(space.id),
      onLeaveSpace: setLeavingSpace,
      onDeleteSpace: setDeletingSpace,
      onToggleFavorite: handleToggleFavorite,
      onRenamePage: setRenamingPage,
      onMovePage: setMovingPageId,
      onDeletePage: setDeletingPageId,
    };

    // The desktop sidebar renders `customContent` (the nested tree). The mobile
    // menu can't render it, so `items` carries the same pages as a plain list:
    // without it the phone menu showed no pages or teamspaces at all.
    const pageItem = (node: KnowledgeTreeNode): MenuItemProps => ({
      title: node.title || t.sidebar.untitled,
      href: `/weldknow/page/${node.id}`,
      icon: pageIcon(node.icon),
    });

    // An empty section shows a dashed add button in its content (desktop) or
    // from `onAdd` (mobile), so its header hides the hover "+" meanwhile.
    const personal = personalSpaces[0];
    if (personal) {
      const privateItems = flattenTree(treesBySpace.get(personal.id) ?? []).map(pageItem);
      groups.push({
        group: t.sidebar.private,
        items: privateItems,
        onAdd: canCreate && personal.canWrite ? () => void handleCreatePage(personal.id, null) : undefined,
        hideHeaderAdd: privateItems.length === 0,
        addLabel: t.sidebar.newPage,
        customContent: <KnowledgeSpaceTree {...treeProps} spaces={[personal]} flat />,
      });
    }

    groups.push({
      group: t.sidebar.teamspaces,
      items: spaces.map((space) => ({
        title: space.name,
        href: `/weldknow?space=${space.id}`,
        icon: space.icon ? pageIcon(space.icon) : Folder,
        subItems: flattenTree(treesBySpace.get(space.id) ?? []).map(pageItem),
      })),
      onAdd: canCreate ? openCreateSpace : undefined,
      hideHeaderAdd: spaces.length === 0,
      addLabel: t.sidebar.createSpace,
      customContent: <KnowledgeSpaceTree {...treeProps} spaces={spaces} />,
    });

    const general: MenuItemProps[] = [
      {
        title: tAll.navigation.moduleSidebar.weldknow.analytics,
        href: '/weldknow/analytics',
        icon: BarChart3,
        isActive: pathname === '/weldknow/analytics',
        permission: 'weldknow:analytics:read',
      },
    ];
    if (canCreate) {
      general.unshift({ title: menu.importPages, href: '/weldknow/import', icon: FileUp, isActive: pathname === '/weldknow/import' });
    }
    // Only someone who may restore a page has a use for the trash.
    if (canUpdate) {
      general.push({ title: t.sidebar.trash, href: '/weldknow/trash', icon: Trash2, isActive: pathname === '/weldknow/trash' });
    }
    groups.push({ group: tAll.navigation.moduleSidebar.groups.general, items: general });

    return groups;
  }, [
    isActive, t, tAll, pathname, waiting, favorites, canCreate, canDelete, canUpdate, spaces, personalSpaces, treesBySpace, spacesLoading,
    treeLoading, loadFailed, retryLoad, activePageId, favoritePageIds, expandedSpaces, expandedPages, toggleSpace, togglePage,
    openCreateSpace, handleCreatePage, handleToggleFavorite,
  ]);

  const dialogs = (
    <>
      <CreateSpaceDialog
        open={showCreateSpace || !!editingSpace}
        onOpenChange={(open) => {
          if (!open) {
            setShowCreateSpace(false);
            setEditingSpace(null);
          }
        }}
        space={editingSpace}
      />

      <SpaceMembersDialog
        space={allSpaces.find((s) => s.id === membersSpaceId) ?? null}
        onOpenChange={(open) => !open && setMembersSpaceId(null)}
      />

      <ConfirmDialog
        open={!!leavingSpace}
        onOpenChange={(open) => !open && setLeavingSpace(null)}
        title={t.teamspaces.leaveTitle}
        description={t.teamspaces.leaveDescription}
        confirmLabel={t.sidebar.leave}
        cancelLabel={t.common.cancel}
        variant="destructive"
        loading={leaveSpace.isPending}
        onConfirm={handleLeaveSpace}
      />

      {movingPageId && (
        <MovePageDialog
          pageId={movingPageId}
          open={!!movingPageId}
          onOpenChange={(open) => !open && setMovingPageId(null)}
        />
      )}

      {renamingPage && (
        <RenamePageDialog
          pageId={renamingPage.id}
          initialTitle={renamingPage.title}
          open={!!renamingPage}
          onOpenChange={(open) => !open && setRenamingPage(null)}
        />
      )}

      <ConfirmDialog
        open={!!deletingPageId}
        onOpenChange={(open) => !open && setDeletingPageId(null)}
        title={t.page.deleteTitle}
        description={t.page.deleteDescription}
        confirmLabel={t.common.delete}
        cancelLabel={t.common.cancel}
        variant="destructive"
        loading={deletePage.isPending}
        onConfirm={handleDeletePage}
      />

      <ConfirmDialog
        open={!!deletingSpace}
        onOpenChange={(open) => !open && setDeletingSpace(null)}
        title={t.space.deleteTitle}
        description={t.space.deleteDescription}
        confirmLabel={t.common.delete}
        cancelLabel={t.common.cancel}
        variant="destructive"
        loading={deleteSpace.isPending}
        onConfirm={handleDeleteSpace}
      />
    </>
  );

  return { menuGroups, dialogs };
}
