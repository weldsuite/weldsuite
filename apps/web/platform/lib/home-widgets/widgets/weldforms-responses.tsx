import { ClipboardList } from 'lucide-react';
import type { SoftTone } from '@weldsuite/ui/components/soft-badge';
import { useForms } from '@/hooks/queries/use-weldforms-queries';
import { useI18n } from '@/lib/i18n/provider';
import { byNewest, listWidget, shortDate } from '../list-widget';

const STATUS_TONE: Record<string, SoftTone> = { published: 'success', draft: 'neutral', closed: 'warning' };

/** Published forms, the one answered last first, with their response count; a row opens the results. */
export const weldformsResponsesWidget = listWidget({
  id: 'weldforms-responses',
  module: 'weldforms',
  icon: ClipboardList,
  emptyKind: 'forms',
  columns: (h) => ({ title: h.form, status: h.status, meta: h.lastResponse }),
  useRows: (maxCount) => {
    const { t, format } = useI18n();
    const tc = t.weldsuiteHome.cards;
    const query = useForms({ status: 'published' });
    const rows = byNewest(query.forms, (f) => f.lastResponseAt)
      .slice(0, maxCount)
      .map((f) => ({
        id: f.id,
        title: f.title || t.weldforms.untitled,
        subtitle: f.responseCount === 1 ? tc.responsesOne : format(tc.responsesOther, { count: f.responseCount }),
        status: { label: tc.formStatus[f.status], tone: STATUS_TONE[f.status] ?? 'neutral' },
        meta: shortDate(f.lastResponseAt),
        href: `/weldforms/${f.id}/results`,
      }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});
