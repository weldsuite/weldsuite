/** Giving an answer, saying what came of it, and taking it back from the message that says so. */
import { toast } from 'sonner';
import {
  isKnowQuestion,
  type AnswerKnowQuestionInput,
  type KnowQuestion,
} from '@weldsuite/app-api-client/schemas/know-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { useAnswerKnowQuestion, useUndoKnowDone } from '@/hooks/queries/use-know-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useMessageColleague } from '../assistant/ask-colleague';
import { useColleagues } from '../assistant/format';

export interface Settled {
  /** Something on the pages changed. */
  changed: boolean;
  pageId: string | null;
}

export function useAnswering() {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.questions;
  const answer = useAnswerKnowQuestion();
  const undo = useUndoKnowDone();
  const message = useMessageColleague();
  const colleagues = useColleagues();

  const takeBack = (ids: readonly string[]) =>
    undo.mutate(ids, {
      onSuccess: () => toast.success(copy.undone),
      onError: (error) => toast.error(t.weldknowAssistant.done.undoFailed, { description: error.message }),
    });

  const give = (
    question: KnowQuestion,
    input: AnswerKnowQuestionInput,
    on: { settled: (settled: Settled) => void; reread: (question: KnowQuestion) => void },
  ) => {
    answer.mutate(
      { id: question.id, input },
      {
        onSuccess: (result) => {
          // Their words became a page, to read before it is kept.
          if (isKnowQuestion(result)) {
            on.reread(result);
            return;
          }
          const changed = result.doneIds.length > 0;
          if (input.how === 'ask' && input.to) {
            void message(input.to, question.id, question.text);
            toast.success(fill(copy.askedToast, { name: colleagues.name(input.to) }));
          } else if (input.how === 'later') toast.success(copy.laterToast);
          else if (input.how === 'no') toast.success(copy.droppedToast);
          else {
            toast.success(question.page ? copy.writtenToast : copy.changedToast, {
              action: changed ? { label: copy.undo, onClick: () => takeBack(result.doneIds) } : undefined,
            });
          }
          on.settled({ changed, pageId: result.pageId });
        },
        onError: (error) => toast.error(copy.answerFailed, { description: error.message }),
      },
    );
  };
  return { give, busy: answer.isPending };
}
