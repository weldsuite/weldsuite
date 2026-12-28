import { ClipboardCheck, PackageMinus } from 'lucide-react';
import type { SoftTone } from '@weldsuite/ui/components/soft-badge';
import { useInfiniteWeldstashPickLists, useWeldstashStock } from '@/hooks/queries/use-weldstash-queries';
import { useI18n } from '@/lib/i18n/provider';
import { uiLocale } from '../common';
import { listWidget, shortDate } from '../list-widget';

/** Products under their low-stock level, with what is still available. */
export const weldstashLowStockWidget = listWidget({
  id: 'weldstash-low-stock',
  module: 'weldstash',
  icon: PackageMinus,
  emptyKind: 'low-stock',
  columns: (h) => ({ title: h.product, meta: h.available }),
  useRows: (maxCount) => {
    const { t } = useI18n();
    const query = useWeldstashStock({ limit: maxCount, lowStockOnly: true });
    const rows = (query.data?.data ?? []).slice(0, maxCount).map((s) => ({
      id: `${s.productId}:${s.warehouseName ?? ''}:${s.locationCode ?? ''}`,
      title: s.productName || t.weldsuiteHome.cards.untitled,
      subtitle: [s.productSku, s.warehouseName].filter(Boolean).join(' · ') || undefined,
      meta: Number(s.quantityAvailable ?? 0).toLocaleString(uiLocale()),
      href: `/weldstash/products?stack=product:${encodeURIComponent(s.productId)}`,
    }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});

const PICK_TONE: Record<string, SoftTone> = { pending: 'neutral', assigned: 'warning', packed: 'success', shipped: 'success' };

/** Pick lists nobody has picked up yet. */
export const weldstashPickListsWidget = listWidget({
  id: 'weldstash-pick-lists',
  module: 'weldstash',
  icon: ClipboardCheck,
  emptyKind: 'pick-lists',
  columns: (h) => ({ title: h.pickList, status: h.status, meta: h.created }),
  useRows: (maxCount) => {
    const { t, format } = useI18n();
    const tc = t.weldsuiteHome.cards;
    const query = useInfiniteWeldstashPickLists({ limit: maxCount, status: 'pending' });
    const lists = query.data?.pages[0]?.data ?? [];
    const rows = lists.slice(0, maxCount).map((p) => ({
      id: p.id,
      title: p.pickListNumber || tc.untitled,
      subtitle: format(tc.pickedOf, { picked: p.pickedItems ?? 0, total: p.totalItems ?? 0 }),
      status: { label: tc.pickStatus[p.status as keyof typeof tc.pickStatus] ?? p.status, tone: PICK_TONE[p.status] ?? 'neutral' },
      meta: shortDate(p.createdAt),
      href: `/weldstash/pick-lists?stack=pick-list:${encodeURIComponent(p.id)}`,
    }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});
