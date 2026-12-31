/**
 * The questions the assistant cannot decide alone, answered one at a time over
 * the list. An answer is saved at once, stays in the list and can be taken back;
 * the next one comes up by itself.
 */
import { useState } from 'react';
import { CircleHelp } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import type { AnswerStashQuestionInput, StashQuestion } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { AssistantDock } from '@/components/app-assistant/dock';
import { useAnswerStashQuestion, useStashQuestions, useUndoStashDone } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { StashListSkeleton } from '../skeletons';
import { useStashFormat } from '../assistant/format';
import { StashGate } from '../assistant/gate';
import { QuestionLead } from './question-lead';
import { QuestionList, type Answered } from './question-list';

function Questions({ questions }: Readonly<{ questions: StashQuestion[] }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.questions;
  const { plural } = useStashFormat();
  const answer = useAnswerStashQuestion();
  const undo = useUndoStashDone();
  const [answered, setAnswered] = useState<readonly Answered[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const gone = new Set(answered.map((entry) => entry.question.id));
  // The caller's own first, then everyone's.
  const open = [...questions].filter((question) => !gone.has(question.id)).sort((a, b) => Number(b.mine) - Number(a.mine));
  const index = Math.max(0, open.findIndex((question) => question.id === chosen));
  const current = open[index];

  const onAnswer = (question: StashQuestion, input: AnswerStashQuestionInput) => {
    answer.mutate(
      { id: question.id, input },
      {
        onSuccess: (result) => {
          setAnswered((entries) => [...entries, { question, how: result.how, doneId: result.doneId }]);
          setChosen(open[index + 1]?.id ?? null);
          toast.success(copy.saved);
        },
        onError: (error) => toast.error(copy.answerFailed, { description: error.message }),
      },
    );
  };

  const onUndo = (entry: Answered) => {
    if (!entry.doneId) return;
    undo.mutate(entry.doneId, {
      onSuccess: () => {
        setAnswered((entries) => entries.filter((other) => other !== entry));
        setChosen(entry.question.id);
        toast.success(copy.undone);
      },
      onError: (error) => toast.error(t.weldstashAssistant.done.undoFailed, { description: error.message }),
    });
  };

  if (open.length === 0 && answered.length === 0) {
    return <EmptyState className="m-6" icon={CircleHelp} title={copy.emptyTitle} description={copy.emptyText} />;
  }
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto scroll-pb-72 pb-72">
        <header className="space-y-1 px-5 pb-4 pt-6">
          <h1 className="text-[29px] font-medium leading-tight tracking-tight">
            {open.length > 0 ? plural(open.length, copy.title) : copy.emptyTitle}
          </h1>
          <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
        </header>
        <QuestionList questions={questions} answered={answered} currentId={current?.id ?? null} onSelect={setChosen} onUndo={onUndo} undoing={undo.isPending} />
      </div>
      {current ? (
        <AssistantDock>
          <QuestionLead
            key={current.id}
            question={current}
            busy={answer.isPending}
            onAnswer={onAnswer}
            steps={{ index, total: open.length, onGo: (next) => setChosen(open[next]?.id ?? null) }}
          />
        </AssistantDock>
      ) : null}
    </div>
  );
}

export default function StashQuestionsPage() {
  const query = useStashQuestions();
  return (
    <div className="h-full min-h-0">
      <StashGate permission="inventory:read" query={query} skeleton={<StashListSkeleton />}>
        {(questions) => <Questions questions={questions} />}
      </StashGate>
    </div>
  );
}
