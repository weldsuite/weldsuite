import { useMemo } from 'react';
import type { MailAiWaitingDraft } from '@weldsuite/app-api-client/schemas/mail-ai';
import type { ReadyWork } from '@weldsuite/app-api-client/schemas/weldagent';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { WORK_APP } from '@/components/weldagent/work/work-item';
import { workName } from '@/components/weldagent/work/work-text';
import { fill } from '@/components/weldagent/visuals/fill';
import { useWaitingDraftAnswers } from '@/hooks/queries/use-draft-answer-queries';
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

/** The mail with its draft answer. */
export function waitingMailPath(mail: MailAiWaitingDraft): string {
  return `/weldmail/${encodeURIComponent(mail.accountId)}/inbox/${encodeURIComponent(mail.messageId)}`;
}

/** Home is a place to start, not an inbox. */
const MOST = 4;
const MOST_MAIL = 2;

/** Whether this deployment has anything that fills the list. */
export const isReadyOffered = () => isModuleOffered('agent') && isFeatureAvailable('assistant-ai');

/** What is ready for the person now: the newest work first, then mail with a draft answer, and always what waits for their yes. */
export function useReadyItems(enabled: boolean): { items: ReadyItem[]; isLoading: boolean } {
  const { t } = useI18n();
  const tr = t.weldsuiteHome.ready;
  const general = t.common.ai.chat.generalAgent;
  const { data, isLoading: loadingWork } = useAgentReady(enabled);
  const { mutate: markSeen } = useMarkWorkSeen();
  const permissions = usePermissionsMaybe();
  const canReadMail = permissions?.can('weldmail:messages:read') ?? false;
  const { data: drafts, isLoading: loadingDrafts } = useWaitingDraftAnswers(
    enabled && canReadMail && isModuleOffered('mail') && isFeatureAvailable('mail-ai'),
  );
  const items = useMemo(() => {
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
    const mail = (drafts ?? []).map(
      (draft): ReadyItem => ({
        key: `mail:${draft.messageId}`,
        app: 'weldmail',
        title: fill(tr.mailTitle, { name: draft.from.name || draft.from.email || '' }),
        source: fill(tr.mailSource, { subject: draft.subject || tr.mailNoSubject }),
        href: waitingMailPath(draft),
        action: tr.mailOpen,
      }),
    );
    const waiting = approvals.slice(0, MOST - 1);
    const answers = mail.slice(0, Math.min(MOST_MAIL, MOST - waiting.length));
    return [...work.slice(0, MOST - waiting.length - answers.length), ...answers, ...waiting];
  }, [data, drafts, general, markSeen, tr]);
  return { items, isLoading: loadingWork || loadingDrafts };
}
