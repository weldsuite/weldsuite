/**
 * "Questions for you": the bank payments the books could not place, with the
 * agent leading through them one at a time. Every answer is booked at once,
 * stays in the list and can be undone; the next question comes up by itself.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { AskQuestionDialog } from '@/components/accounting/questions/ask-question-dialog';
import { AppIcon } from '@/components/app-icon';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { useObjectPanelUrlSync } from '@/components/object-panel';
import { LeadIsland, type LeadSteps } from '@/components/weldagent/work/lead-island';
import {
  isBooksAssistantAiAvailable,
  isBooksAssistantAvailable,
  useAnswerQuestion,
  useAssistantIdea,
  useAssistantQuestions,
  useThinkAboutLine,
  useUndoAnswer,
} from '@/hooks/queries/use-weldbooks-assistant-queries';
import { isQuestionsAvailable, useInfiniteQuestions } from '@/hooks/queries/use-weldbooks-questions-queries';
import { useWorkspaceMembers } from '@/hooks/queries/use-weldchat-queries';
import type { AnswerInput, AssistantQuestion } from '@/lib/api/domains/weldbooks-assistant';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { useProcessLedger } from '../../banking/process/use-process-state';
import { bookedText, counterparty, fill, isMoneyIn, plainAmount, stepOf } from '../question-model';
import { PaymentList, type Answered } from './payment-list';
import { QuestionLead } from './question-lead';

const NO_IDS: readonly string[] = [];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

/** The names behind member ids; one that left the workspace is skipped. */
function useMemberNames(ids: readonly string[]): string | null {
  const { data } = useWorkspaceMembers();
  return useMemo(() => {
    const rows: Array<{ userId?: string; name?: string }> = data?.data ?? [];
    const names = ids.flatMap((id) => rows.find((row) => row.userId === id)?.name ?? []);
    return names.length > 0 ? new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(names) : null;
  }, [data, ids]);
}

/** The question a colleague was asked about this payment, and what came back; null when nobody was asked. */
function useAsked(lineId: string): { name: string; reply: string | null } | null {
  const { data } = useInfiniteQuestions({ recordType: 'bank_transaction', recordId: lineId });
  // The newest question; one that was closed has nothing to add.
  const asked = data?.items.find((item) => item.recordId === lineId && item.status !== 'resolved');
  if (!asked) return null;
  const reply = asked.lastReply?.text.trim() || null;
  const names = asked.askedTo.flatMap((person) => person.name ?? []);
  const name = (reply && asked.lastReply?.by.name) || new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(names);
  return name ? { name, reply } : null;
}

function CurrentQuestion({
  question,
  steps,
  pending,
  error,
  onAnswer,
  onAsked,
}: Readonly<{
  question: AssistantQuestion;
  steps: LeadSteps;
  pending: boolean;
  error: string | null;
  onAnswer: (question: AssistantQuestion, input: AnswerInput, accountName: string | null) => void;
  onAsked: () => void;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const { ledgerAccounts, taxRates } = useProcessLedger();
  const canAnswer = useCan('banking:update');
  const canRemember = useCan('banking:create');
  const [asking, setAsking] = useState(false);
  const think = useThinkAboutLine();
  // Only a payment nobody knows needs a guess; the rest the books answer themselves.
  const idea = useAssistantIdea(question.id, { enabled: canAnswer && question.kind === 'new' });
  const waitedFor = useMemberNames(question.waited ? question.askedTo : NO_IDS);
  const asked = useAsked(question.id);
  const { line } = question;

  return (
    <>
      <QuestionLead
        question={question}
        steps={steps}
        accounts={ledgerAccounts}
        taxRates={taxRates}
        idea={idea.data ?? null}
        ideaPending={idea.isLoading}
        think={isBooksAssistantAiAvailable() ? (text) => think.mutateAsync({ lineId: question.id, text }) : undefined}
        readOnly={!canAnswer}
        pending={pending}
        error={error}
        canRemember={canRemember}
        waitedFor={waitedFor}
        asked={asked}
        onAnswer={(input, name) => onAnswer(question, canRemember ? input : { ...input, remember: false }, name)}
        onAskSomeone={isQuestionsAvailable() ? () => setAsking(true) : undefined}
      />
      {isQuestionsAvailable() ? (
        <AskQuestionDialog
          open={asking}
          onOpenChange={setAsking}
          recordType="bank_transaction"
          recordId={question.id}
          choosePeople
          defaultText={fill(isMoneyIn(line.amount) ? copy.askTextIn : copy.askText, {
            amount: formatMoney(plainAmount(line.amount), line.currency),
            name: counterparty(question, copy),
            date: formatDate(line.date),
          })}
          onAsked={onAsked}
        />
      ) : null}
    </>
  );
}

/** The state of one visit: what was answered, which question is up, and what a screen reader hears. */
function useQuestionVisit(questions: readonly AssistantQuestion[]) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const answer = useAnswerQuestion();
  const undo = useUndoAnswer();
  const [answered, setAnswered] = useState<readonly Answered[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [error, setError] = useState<string | null>(null);

  const open = useMemo(() => {
    const booked = new Set(answered.flatMap((entry) => [entry.question.id, ...entry.lineIds]));
    return questions.filter((question) => !booked.has(question.id));
  }, [questions, answered]);
  const step = stepOf(open, chosen);

  const choose = (id: string | null) => {
    setError(null);
    setChosen(id);
  };

  const book = (question: AssistantQuestion, input: AnswerInput, accountName: string | null) => {
    if (answer.isPending) return;
    setError(null);
    answer.mutate(
      { lineId: question.id, input },
      {
        onSuccess: (result) => {
          const more = result.booked.filter((id) => id !== question.id).length;
          const text = [
            bookedText(input, accountName, copy),
            more > 0 ? plural(more, copy.bookedAlso, getLocale()) : null,
            result.rule ? copy.bookedRule : null,
          ]
            .filter(Boolean)
            .join(' ');
          setAnswered((current) => [...current, { question, bookedTo: accountName ?? bookedText(input, accountName, copy), lineIds: result.booked, ruleId: result.rule?.id ?? null }]);
          setSaid(text);
          setChosen(step.next);
        },
        onError: (cause) => setError(`${copy.failed}: ${messageOf(cause)}`),
      },
    );
  };

  const putBack = (entry: Answered) => {
    if (undo.isPending) return;
    const back = () => setAnswered((current) => current.filter((other) => other !== entry));
    undo.mutate(
      { lineIds: entry.lineIds, ruleId: entry.ruleId },
      {
        onSuccess: () => {
          back();
          choose(entry.question.id);
          setSaid(copy.undone);
        },
        onError: (cause) => {
          // Part of it may be back: the list says which, so none is held back here.
          back();
          setError(`${copy.undoFailed}: ${messageOf(cause)}`);
        },
      },
    );
  };

  return { answered, open, step, said, error, choose, book, putBack, booking: answer.isPending, undoing: undo.isPending };
}

export default function AssistantQuestionsPage() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  useObjectPanelUrlSync('/weldbooks/today/questions');
  const [mineOnly, setMineOnly] = useState(true);
  const query = useAssistantQuestions(mineOnly);
  const { data } = query;
  const visit = useQuestionVisit(data?.questions ?? NO_QUESTIONS);
  const { current, index, next } = visit.step;
  const currentId = current?.id ?? null;
  const leadRef = useRef<HTMLDivElement | null>(null);
  const shownId = useRef<string | null>(null);

  // The next question takes the focus, so the keyboard and a screen reader follow; not on the first one.
  useEffect(() => {
    if (shownId.current && currentId && shownId.current !== currentId) leadRef.current?.focus({ preventScroll: true });
    shownId.current = currentId ?? shownId.current;
  }, [currentId]);

  if (!isBooksAssistantAvailable()) return <EditionUnavailablePage />;

  const others = data?.others ?? 0;
  const steps: LeadSteps = {
    index,
    total: visit.open.length,
    onGo: (to) => visit.choose(visit.open[to]?.id ?? null),
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className="flex min-h-[53px] shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-2 md:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className="shrink-0">
            <AppIcon icon="weldbooks" className="size-6" />
          </span>
          <h1 className="truncate text-[15px] font-medium">{copy.title}</h1>
        </div>
        {others > 0 || !mineOnly ? (
          <Button variant="outline" size="sm" onClick={() => setMineOnly((mine) => !mine)}>
            {mineOnly ? copy.showOthers : copy.showMine}
          </Button>
        ) : null}
      </header>
      {/* Always in the page, so a screen reader hears each answer. */}
      <p role="status" className="sr-only">
        {visit.said}
      </p>
      {/* Room under the last payment, so the agent never covers it. */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-80">
        <Payments query={query} visit={visit} currentId={currentId} othersWaiting={mineOnly ? others : 0} />
      </div>
      <div ref={leadRef} tabIndex={-1} className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center outline-none sm:bottom-6 [&>*]:pointer-events-auto">
        {current ? (
          <CurrentQuestion
            key={current.id}
            question={current}
            steps={steps}
            pending={visit.booking}
            error={visit.error}
            onAnswer={visit.book}
            // Someone else has it now: on to the next one.
            onAsked={() => visit.choose(next)}
          />
        ) : null}
        {!current && visit.answered.length > 0 ? <LeadIsland headline={copy.emptyTitle} detail={copy.emptyDescription} /> : null}
      </div>
    </div>
  );
}

const NO_QUESTIONS: readonly AssistantQuestion[] = [];

function Payments({
  query,
  visit,
  currentId,
  othersWaiting,
}: Readonly<{
  query: ReturnType<typeof useAssistantQuestions>;
  visit: ReturnType<typeof useQuestionVisit>;
  currentId: string | null;
  /** Questions for colleagues that this list leaves out. */
  othersWaiting: number;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  if (query.isError && !query.data) {
    return (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!query.data) {
    return (
      <ScreenSkeleton className="p-6">
        <SectionCardSkeleton lines={6} />
      </ScreenSkeleton>
    );
  }
  if (visit.open.length === 0 && visit.answered.length === 0) {
    return (
      <EmptyState
        icon={CheckCircle2}
        title={copy.emptyTitle}
        description={othersWaiting > 0 ? plural(othersWaiting, copy.emptyOthers, getLocale()) : copy.emptyDescription}
      />
    );
  }
  return (
    <PaymentList
      answered={visit.answered}
      open={visit.open}
      currentId={currentId}
      undoing={visit.undoing}
      onChoose={visit.choose}
      onUndo={visit.putBack}
    />
  );
}
