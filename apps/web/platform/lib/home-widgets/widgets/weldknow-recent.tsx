import { BookOpen } from 'lucide-react';
import { useKnowledgePageTree, useKnowledgeSpaces } from '@/hooks/queries/use-knowledge-queries';
import { useI18n } from '@/lib/i18n/provider';
import { byNewest, listWidget, shortDate } from '../list-widget';

/** The pages changed last, in the spaces the person is in (the tree also holds open teamspaces they never joined). */
export const weldknowRecentWidget = listWidget({
  id: 'weldknow-recent',
  module: 'weldknow',
  icon: BookOpen,
  emptyKind: 'pages',
  columns: (h) => ({ title: h.page, meta: h.updated }),
  useRows: (maxCount) => {
    const { t } = useI18n();
    const tree = useKnowledgePageTree();
    const spaces = useKnowledgeSpaces();
    const mine = new Map(
      (spaces.data?.data ?? []).filter((s) => s.kind === 'personal' || s.isMember).map((s) => [s.id, s.name]),
    );
    const rows = byNewest(
      (tree.data?.data ?? []).filter((p) => mine.has(p.spaceId)),
      (p) => p.updatedAt,
    )
      .slice(0, maxCount)
      .map((p) => ({
        id: p.id,
        title: p.title || t.weldsuiteHome.cards.untitled,
        subtitle: mine.get(p.spaceId),
        meta: shortDate(p.updatedAt),
        href: `/weldknow/page/${p.id}`,
      }));
    return { rows, isLoading: tree.isLoading || spaces.isLoading, isError: tree.isError || spaces.isError };
  },
});
