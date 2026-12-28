import { Bot } from 'lucide-react';
import type { SoftTone } from '@weldsuite/ui/components/soft-badge';
import { useCan } from '@weldsuite/permissions/react';
import { useAgents } from '@/hooks/queries/use-agent-queries';
import { agentBadge } from '@/app/agents/components/agent-state';
import { useI18n } from '@/lib/i18n/provider';
import { byNewest, listWidget, shortDate } from '../list-widget';

const BADGE_TONE: Record<string, SoftTone> = { active: 'success', setup: 'warning', paused: 'neutral', draft: 'neutral' };

/** The workspace's agents, the one that ran last first, with their state and last run. */
export const weldagentAgentsWidget = listWidget({
  id: 'weldagent-agents',
  module: 'weldagent',
  icon: Bot,
  emptyKind: 'agents',
  columns: (h) => ({ title: h.agent, status: h.status, meta: h.lastRun }),
  useRows: (maxCount) => {
    const { t } = useI18n();
    const tc = t.weldsuiteHome.cards;
    const canRead = useCan('weldagent:read');
    const query = useAgents(undefined, canRead);
    const rows = byNewest(query.data ?? [], (a) => a.lastRunAt ?? a.updatedAt)
      .slice(0, maxCount)
      .map((a) => {
        const badge = agentBadge(a);
        return {
          id: a.id,
          title: a.name || tc.untitled,
          subtitle: a.description ?? undefined,
          status: { label: tc.agentStatus[badge], tone: BADGE_TONE[badge] ?? 'neutral' },
          meta: shortDate(a.lastRunAt),
          href: `/agents/${a.id}`,
        };
      });
    return { rows, isLoading: canRead && query.isLoading, isError: canRead && query.isError };
  },
});
