import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { answerFromOptions } from '@weldsuite/app-api-client/schemas/weldagent-questions';
import { fill } from '../visuals/fill';
import { setChangeState, useChangeState } from './change-state';
import { leadOf } from './lead';
import { LeadIsland, type LeadAction } from './lead-island';
import type { WorkContextValue } from './work-context';
import { changedCells, getWorkStrings, refusalText } from './work-text';

/** The agent over its work on the whole page: from the chat behind it, one thing at a time. */
export function WorkLead({ context, open }: Readonly<{ context: WorkContextValue; open: WorkVisual }>) {
  const t = getWorkStrings();
  const { chat, step, goToStep, putBack, setMode } = context;
  const newest = context.items[0];
  const isNewest = !newest || (newest.kind === open.kind && newest.id === open.id);
  const reply = chat?.reply?.content ?? null;
  const replyId = chat?.reply?.id ?? null;
  /** The answer after which the person went on to the places of the work. */
  const [walkedAfter, setWalkedAfter] = useState<string | null>(null);
  const lead = useMemo(() => leadOf(open, reply, isNewest), [open, reply, isNewest]);
  const proposed = lead.changes.filter((change) => change.proposal && change.before && change.after);
  const changeId = proposed[0]?.changeId ?? '';
  const decided = useChangeState(changeId);
  const points = open.points ?? [];
  const point = points[step];

  let { headline } = lead;
  const reading = lead.answers && walkedAfter !== replyId;
  let detail = points.length > 1 && point && !reading ? point.label : lead.detail;
  let actions: LeadAction[] = [];
  if (chat?.question && isNewest) {
    const { question, options, multiSelect } = chat.question;
    [headline, detail] = [question, ''];
    // Several answers at once are picked on the card in the chat.
    actions = multiSelect
      ? [{ label: t.showChat, onSelect: () => setMode('side') }]
      : options.map(({ label }) => ({ label, onSelect: () => chat.send(answerFromOptions([label])) }));
  } else if (chat?.needsYou) {
    [headline, detail] = [t.needsYou, ''];
    actions = [{ label: t.showChat, onSelect: () => setMode('side') }];
  } else if (proposed.length > 0 && !decided) {
    detail = fill(t.proposed, { cells: changedCells(proposed) });
    const takeOut = async () => {
      const outcome = await putBack(proposed, 'before');
      if (outcome === 'done') setChangeState(changeId, 'undone');
      else toast.error(refusalText(outcome));
    };
    actions = [
      { label: t.keep, onSelect: () => setChangeState(changeId, 'kept') },
      { label: t.takeOut, onSelect: () => void takeOut() },
    ];
  } else if (chat) {
    actions = lead.next.map(({ label, prompt }) => ({ label, onSelect: () => chat.send(prompt) }));
  }
  const walk = (to: number) => {
    setWalkedAfter(replyId);
    goToStep(to);
  };
  // Nothing to say and nobody to talk to (a card opened from a channel).
  if (!headline && !chat) return null;

  return (
    <LeadIsland
      className="absolute bottom-14 left-1/2 z-20 -translate-x-1/2 animate-in fade-in-0 slide-in-from-bottom-4 duration-200"
      headline={headline || fill(t.leadAbout, { name: open.title || t.kinds[open.kind] })}
      detail={detail}
      actions={actions}
      steps={points.length > 1 ? { index: step, total: points.length, onGo: walk } : undefined}
      busy={chat?.busy}
      onSay={chat?.send}
    />
  );
}
