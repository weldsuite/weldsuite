/**
 * The questions the assistant cannot decide alone, one at a time, over the page
 * each is about. An answer counts at once and can be taken back; the next one
 * comes up by itself.
 */
import { useState } from 'react';
import { CheckCircle2, CircleHelp } from 'lucide-react';
import type { KnowQuestion } from '@weldsuite/app-api-client/schemas/know-assistant';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { AssistantDock } from '@/components/app-assistant/dock';
import { useKnowQuestions } from '@/hooks/queries/use-know-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useSearchParams } from '@/lib/router';
import { KnowGate } from '../assistant/gate';
import { WeldKnowPageSkeleton } from '../skeletons';
import { QuestionLead } from './question-lead';
import { QuestionView } from './question-view';
import { useAnswering } from './use-answering';

/** After the last answer: what came of them. */
function AllDone({ changed }: Readonly<{ changed: boolean }>) {
  const copy = useI18n().t.weldknowAssistant.questions;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center" role="status">
      <CheckCircle2 className="size-9 text-agent-ink" aria-hidden="true" />
      <h1 className="text-2xl font-medium tracking-tight">{copy.allDoneTitle}</h1>
      <p className="max-w-md text-[15px] text-muted-foreground">{changed ? copy.allDoneChanged : copy.allDoneNothing}</p>
      <div className="flex flex-wrap justify-center gap-2 pt-2">
        <Button asChild>
          <Link href="/weldknow">{copy.back}</Link>
        </Button>
        {changed ? (
          <Button asChild variant="outline">
            <Link href="/weldknow/done">{copy.seeDone}</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function Questions({ questions }: Readonly<{ questions: KnowQuestion[] }>) {
  const copy = useI18n().t.weldknowAssistant.questions;
  const wanted = useSearchParams().get('question');
  const { give, busy } = useAnswering();
  const [chosen, setChosen] = useState<string | null>(wanted);
  const [settled, setSettled] = useState<ReadonlyMap<string, boolean>>(new Map());
  /** Questions whose words became a page, until the list has it too. */
  const [reread, setReread] = useState<ReadonlyMap<string, KnowQuestion>>(new Map());
  const [space, setSpace] = useState<{ id: string; spaceId: string } | null>(null);

  const open = questions.filter((question) => !settled.has(question.id)).map((question) => reread.get(question.id) ?? question);
  const index = Math.max(0, open.findIndex((question) => question.id === chosen));
  const current = open[index];

  if (!current) {
    if (settled.size > 0) return <AllDone changed={[...settled.values()].some(Boolean)} />;
    return <EmptyState className="m-6 border-0 pt-24" icon={CircleHelp} title={copy.emptyTitle} description={copy.emptyText} />;
  }
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div key={current.id} className="min-h-0 flex-1 overflow-y-auto scroll-pb-72 pb-80">
        <QuestionView question={current} />
      </div>
      <AssistantDock>
        <QuestionLead
          question={current}
          busy={busy}
          spaceId={space?.id === current.id ? space.spaceId : null}
          onSpaceChange={(spaceId) => setSpace({ id: current.id, spaceId })}
          steps={{ index, total: open.length, onGo: (next) => setChosen(open[next]?.id ?? null) }}
          onAnswer={(question, input) =>
            give(question, input, {
              reread: (page) => setReread((map) => new Map(map).set(page.id, page)),
              settled: ({ changed }) => {
                setChosen(open[index + 1]?.id ?? null);
                setSettled((map) => new Map(map).set(question.id, changed));
              },
            })
          }
        />
      </AssistantDock>
    </div>
  );
}

export default function KnowQuestionsPage() {
  const query = useKnowQuestions();
  return (
    <div className="h-full min-h-0">
      <KnowGate permission="knowledge:read" query={query} skeleton={<WeldKnowPageSkeleton />}>
        {(questions) => <Questions questions={questions} />}
      </KnowGate>
    </div>
  );
}
