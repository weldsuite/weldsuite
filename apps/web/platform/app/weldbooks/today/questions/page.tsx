/**
 * "Questions for you": the bank lines the books could not place, one at a
 * time. Every answer is booked at once and can be undone; the next question
 * comes up by itself.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { AskQuestionDialog } from '@/components/accounting/questions/ask-question-dialog';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { useObjectPanelUrlSync } from '@/components/object-panel';
import {
  isBooksAssistantAiAvailable,
  isBooksAssistantAvailable,
  useAnswerQuestion,
  useAssistantIdea,
  useAssistantQuestions,
  useThinkAboutLine,
  useUndoAnswer,
} from '@/hooks/queries/use-weldbooks-assistant-queries';
import { isQuestionsAvailable } from '@/hooks/queries/use-weldbooks-questions-queries';
import { useWorkspaceMembers } from '@/hooks/queries/use-weldchat-queries';
import type { AnswerInput, AssistantQuestion } from '@/lib/api/domains/weldbooks-assistant';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { useProcessLedger } from '../../banking/process/use-process-state';
import { bookedText, counterparty, fill, isMoneyIn, nextQuestion, plainAmount } from '../question-model';
import { QuestionCard } from './question-card';

const NOBODY: ReadonlySet<string> = new Set();

interface LastAnswer {
  text: string;
  /** Empty once undone. */
  lineIds: string[];
  ruleId: string | null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

/** `set` with `ids` in it, or out of it. */
function withIds(set: ReadonlySet<string>, ids: readonly string[], inside: boolean): ReadonlySet<string> {
  const next = new Set(set);
  for (const id of ids) {
    if (inside) next.add(id);
    else next.delete(id);
  }
  return next;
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

const NO_IDS: readonly string[] = [];

function CurrentQuestion({
  question,
  pending,
  error,
  onAnswer,
  onLater,
}: Readonly<{
  question: AssistantQuestion;
  pending: boolean;
  error: string | null;
  onAnswer: (question: AssistantQuestion, input: AnswerInput, accountName: string | null) => void;
  onLater: () => void;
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
  const { line } = question;

  return (
    <>
      <QuestionCard
        question={question}
        accounts={ledgerAccounts}
        taxRates={taxRates}
        idea={idea.data ?? null}
        ideaPending={idea.isLoading}
        canThink={isBooksAssistantAiAvailable()}
        think={(text) => think.mutateAsync({ lineId: question.id, text })}
        readOnly={!canAnswer}
        pending={pending}
        error={error}
        canRemember={canRemember}
        canAskSomeone={isQuestionsAvailable()}
        waitedFor={waitedFor}
        onAnswer={(input, name) => onAnswer(question, canRemember ? input : { ...input, remember: false }, name)}
        onLater={onLater}
        onAskSomeone={() => setAsking(true)}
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
          // Someone else has it now: on to the next one.
          onAsked={onLater}
        />
      ) : null}
    </>
  );
}

/** The state of one visit: what was answered, what was put off, and the last answer to undo. */
function useQuestionVisit() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const answer = useAnswerQuestion();
  const undo = useUndoAnswer();
  const [answered, setAnswered] = useState<ReadonlySet<string>>(NOBODY);
  const [later, setLater] = useState<ReadonlySet<string>>(NOBODY);
  const [last, setLast] = useState<LastAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);

  const book = (question: AssistantQuestion, input: AnswerInput, accountName: string | null) => {
    if (answer.isPending) return;
    setError(null);
    answer.mutate(
      { lineId: question.id, input },
      {
        onSuccess: (result) => {
          setAnswered((current) => withIds(current, [question.id, ...result.booked], true));
          const more = result.booked.filter((id) => id !== question.id).length;
          setLast({
            text: [
              bookedText(input, accountName, copy),
              more > 0 ? plural(more, copy.bookedAlso, getLocale()) : null,
              result.rule ? copy.bookedRule : null,
            ]
              .filter(Boolean)
              .join(' '),
            lineIds: result.booked,
            ruleId: result.rule?.id ?? null,
          });
        },
        onError: (cause) => setError(messageOf(cause)),
      },
    );
  };

  const putBack = () => {
    if (!last || last.lineIds.length === 0 || undo.isPending) return;
    const { lineIds, ruleId } = last;
    undo.mutate(
      { lineIds, ruleId },
      {
        onSuccess: () => {
          setAnswered((current) => withIds(current, lineIds, false));
          setLater((current) => withIds(current, lineIds, false));
          setLast({ text: copy.undone, lineIds: [], ruleId: null });
        },
        onError: (cause) => {
          // Part of it may be back: the list says which, so none is held back here.
          setAnswered((current) => withIds(current, lineIds, false));
          setLast({ text: `${copy.undoFailed}: ${messageOf(cause)}`, lineIds: [], ruleId: null });
        },
      },
    );
  };

  const putOff = (id: string) => {
    setError(null);
    // Once everything was put off, the round starts again.
    setLater((current) => (current.has(id) ? new Set([id]) : withIds(current, [id], true)));
  };

  return { answered, later, last, error, book, putBack, putOff, booking: answer.isPending, undoing: undo.isPending };
}

type Visit = ReturnType<typeof useQuestionVisit>;

/** What the last answer did. Always in the page, so a screen reader hears each answer; it stays until the next one. */
function LastAnswer({ visit }: Readonly<{ visit: Visit }>) {
  const { t } = useI18n();
  const { last } = visit;
  return (
    <div role="status" className="flex min-h-8 flex-wrap items-center gap-2 text-sm">
      {last ? <span>{last.text}</span> : null}
      {last && last.lineIds.length > 0 ? (
        <Button variant="outline" size="sm" disabled={visit.undoing} onClick={visit.putBack}>
          {t.weldbooksAssistant.questions.undo}
        </Button>
      ) : null}
    </div>
  );
}

function QuestionBody({
  query,
  current,
  visit,
  othersWaiting,
}: Readonly<{
  query: ReturnType<typeof useAssistantQuestions>;
  current: ReturnType<typeof nextQuestion>['current'];
  visit: Visit;
  /** Questions for colleagues that this list leaves out. */
  othersWaiting: number;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  if (query.isError && !query.data) {
    return <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />;
  }
  if (!query.data) {
    return (
      <ScreenSkeleton>
        <SectionCardSkeleton lines={6} />
      </ScreenSkeleton>
    );
  }
  if (current) {
    return (
      <CurrentQuestion
        key={current.id}
        question={current}
        pending={visit.booking}
        error={visit.error}
        onAnswer={visit.book}
        onLater={() => visit.putOff(current.id)}
      />
    );
  }
  return (
    <EmptyState
      icon={CheckCircle2}
      title={copy.emptyTitle}
      description={othersWaiting > 0 ? plural(othersWaiting, copy.emptyOthers, getLocale()) : copy.emptyDescription}
    />
  );
}

export default function AssistantQuestionsPage() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  useObjectPanelUrlSync('/weldbooks/today/questions');
  const [mineOnly, setMineOnly] = useState(true);
  const query = useAssistantQuestions(mineOnly);
  const visit = useQuestionVisit();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const locale = getLocale();
  const available = isBooksAssistantAvailable();

  const { data } = query;
  const { current, left } = nextQuestion(data?.questions ?? [], visit.answered, visit.later);
  const currentId = current?.id ?? null;
  const shownId = useRef<string | null>(null);

  // The next question takes the focus, so the keyboard and a screen reader follow; not on the first one.
  useEffect(() => {
    if (shownId.current && currentId && shownId.current !== currentId) {
      cardRef.current?.querySelector<HTMLElement>('[data-question-heading]')?.focus({ preventScroll: true });
    }
    shownId.current = currentId ?? shownId.current;
  }, [currentId]);

  if (!available) return <EditionUnavailablePage />;

  // What the server counted, less what this visit answered since.
  const answeredHere = (data?.questions ?? []).length - left;
  const counted = (mineOnly ? data?.mine : data?.total) ?? 0;
  const total = Math.max(left, counted - answeredHere);
  const others = data ? Math.max(0, data.total - data.mine) : 0;

  return (
    <PageColumn className="space-y-6 py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold leading-tight">{copy.title}</h1>
          <p className="text-sm text-muted-foreground">{copy.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {current ? <p className="text-sm tabular-nums text-muted-foreground">{plural(total, copy.left, locale)}</p> : null}
          {others > 0 || !mineOnly ? (
            <Button variant="outline" size="sm" onClick={() => setMineOnly((mine) => !mine)}>
              {mineOnly ? copy.showOthers : copy.showMine}
            </Button>
          ) : null}
        </div>
      </header>
      <LastAnswer visit={visit} />
      <div ref={cardRef}>
        <QuestionBody query={query} current={current} visit={visit} othersWaiting={mineOnly ? others : 0} />
      </div>
    </PageColumn>
  );
}
