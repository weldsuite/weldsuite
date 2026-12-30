/**
 * The questions about orders, one after another, in an island over the list.
 * Answering brings up the next one.
 */
import { useState } from 'react';
import type { OrderQuestion } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { AssistantDock } from '@/components/app-assistant/dock';
import { LeadIsland, type LeadSteps } from '@/components/weldagent/work/lead-island';
import { useI18n } from '@/lib/i18n/provider';
import { fill } from '../../lib/text';
import { useOrderAnswering } from '../use-order-answering';

/** Which question is up: kept by id, so an answered one falls away and the next takes its place. */
export function useQuestionQueue(questions: readonly OrderQuestion[]) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [done, setDone] = useState<readonly string[]>([]);
  const open = questions.filter((question) => !done.includes(question.id));
  const found = open.findIndex((question) => question.id === chosen);
  const index = found < 0 ? 0 : found;
  return {
    current: open[index] ?? null,
    index,
    total: open.length,
    open,
    go: (next: number) => setChosen(open[next]?.id ?? null),
    finish: (id: string) => {
      setChosen(open[index + 1]?.id ?? null);
      setDone((ids) => [...ids, id]);
    },
  };
}

function Lead({
  question,
  steps,
  onAnswered,
  foldOnPhone,
}: Readonly<{ question: OrderQuestion; steps: LeadSteps; foldOnPhone: boolean; onAnswered: (said: string) => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.question;
  const answering = useOrderAnswering(question, (how) => onAnswered(fill(copy.answered[how], { number: question.orderNumber })));
  return (
    <>
      <LeadIsland
        foldOnPhone={foldOnPhone}
        headline={answering.headline}
        detail={answering.detail}
        actions={answering.actions}
        steps={steps}
        busy={answering.busy}
        onSay={answering.onSay}
        sayPlaceholder={copy.say}
      >
        {answering.children}
      </LeadIsland>
      {answering.dialog}
    </>
  );
}

export function OrderIsland({ queue }: Readonly<{ queue: ReturnType<typeof useQuestionQueue> }>) {
  const [said, setSaid] = useState('');
  const { current } = queue;
  return (
    <>
      <p role="status" className="sr-only">
        {said}
      </p>
      {current ? (
        <AssistantDock>
          <Lead
            key={current.id}
            foldOnPhone={said === ''}
            question={current}
            steps={{ index: queue.index, total: queue.total, onGo: queue.go }}
            onAnswered={(text) => {
              setSaid(text);
              queue.finish(current.id);
            }}
          />
        </AssistantDock>
      ) : null}
    </>
  );
}
