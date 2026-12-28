import { ListChecks } from 'lucide-react';
import { useWelddataLists } from '@/hooks/queries/use-welddata-queries';
import { useI18n } from '@/lib/i18n/provider';
import { byNewest, listWidget, shortDate } from '../list-widget';

/** Lead lists, the one changed last first, with how many leads each holds. */
export const welddataListsWidget = listWidget({
  id: 'welddata-lists',
  module: 'welddata',
  icon: ListChecks,
  emptyKind: 'lead-lists',
  columns: (h) => ({ title: h.list, meta: h.updated }),
  useRows: (maxCount) => {
    const { t, format } = useI18n();
    const tc = t.weldsuiteHome.cards;
    const query = useWelddataLists();
    const rows = byNewest(query.data?.data ?? [], (l) => l.updatedAt)
      .slice(0, maxCount)
      .map((l) => ({
        id: l.id,
        title: l.name || tc.untitled,
        subtitle: l.leadCount === 1 ? tc.leadsOne : format(tc.leadsOther, { count: l.leadCount ?? 0 }),
        meta: shortDate(l.updatedAt),
        href: `/welddata/lists/${l.id}`,
      }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});
