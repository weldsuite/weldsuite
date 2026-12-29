import { useMemo } from 'react';
import type { ReadyWork } from '@weldsuite/app-api-client/schemas/weldagent';
import { WORK_APP } from '@/components/weldagent/work/work-item';
import { workName } from '@/components/weldagent/work/work-text';
import { fill } from '@/components/weldagent/visuals/fill';
import { useAgentReady, useMarkWorkSeen } from '@/hooks/queries/use-weldagent-queries';
import { isFeatureAvailable, isModuleOffered } from '@/lib/edition';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import type { ReadyItem } from './ready-list';
import { barsOf, WorkBars } from './work-bars';

/** Where the work opens: the chat it was made in, with the agent leading through it. */
export function readyWorkPath(item: ReadyWork): string {
  const show = `show=${encodeURIComponent(item.work.id)}`;
  return item.agentId
    ? `/agents/${encodeURIComponent(item.agentId)}?${show}`
    : `/new-chat?conversation=${encodeURIComponent(item.conversationId)}&${show}`;
}

/** Home is a place to start, not an inbox. */
const MOST = 4;

/** Whether this deployment has anything that fills the list. */
export const isReadyOffered = () => isModuleOffered('agent') && isFeatureAvailable('assistant-ai');

/** What is ready for the person now, the newest work first and always with what waits for their yes. */
export function useReadyItems(enabled: boolean): ReadyItem[] {
  const { t } = useI18n();
  const tr = t.weldsuiteHome.ready;
  const general = t.common.ai.chat.generalAgent;
  const { data } = useAgentReady(enabled);
  const { mutate: markSeen } = useMarkWorkSeen();
  return useMemo(() => {
    const work = (data?.work ?? []).filter((item) => item.work.kind in WORK_APP).map((item, i): ReadyItem => {
      const bars = i === 0 ? barsOf(item.work) : null;
      return {
        key: `agent:${item.messageId}`,
        app: WORK_APP[item.work.kind].code,
        title: item.work.finding ?? workName(item.work),
        source: fill(tr.source, { name: workName(item.work), agent: item.agentName ?? general }),
        detail: item.work.detail,
        picture: bars ? <WorkBars bars={bars} /> : undefined,
        href: readyWorkPath(item),
        action: i === 0 ? tr.takeMeThrough : tr.showMe,
        onDismiss: () => markSeen(item.conversationId),
      };
    });
    const approvals = (data?.approvals ?? []).map(
      ({ agentId, agentName, count }): ReadyItem => ({
        key: `approval:${agentId}`,
        app: 'weldagent',
        title: plural(count, tr.approvals, getLocale()),
        source: fill(tr.from, { agent: agentName }),
        href: `/agents/${encodeURIComponent(agentId)}`,
        action: tr.look,
      }),
    );
    const waiting = approvals.slice(0, MOST - 1);
    return [...work.slice(0, MOST - waiting.length), ...waiting];
  }, [data, general, markSeen, tr]);
}
