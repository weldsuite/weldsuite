/**
 * An answer from the pages, with a number behind each sentence for the page it
 * comes from; or that no page says it, with who may know. What somebody tells
 * instead of asks goes on to the changes it makes.
 */
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, FileText, Pencil, Search } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import type { KnowAnswer, KnowPageSource } from '@weldsuite/app-api-client/schemas/know-assistant';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { AppIcon } from '@/components/app-icon';
import { fill } from '@/components/weldagent/visuals/fill';
import { isKnowAssistantAiAvailable, useAskKnowColleague, useKnowAnswer, useTellKnow } from '@/hooks/queries/use-know-assistant-queries';
import { isFeatureAvailable, isModuleOffered } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { PickColleague, useMessageColleague } from '../assistant/ask-colleague';
import { useColleagues, useKnowFormat } from '../assistant/format';

const SOURCES_ID = 'know-answer-sources';

/** `[2]` behind a sentence: jumps to the page in the list under the answer. */
function SourceNumber({ index, title }: Readonly<{ index: number; title: string }>) {
  const { t } = useI18n();
  return (
    <a
      href={`#${SOURCES_ID}-${index}`}
      aria-label={fill(t.weldknowAssistant.answer.sourceNumber, { number: index + 1, title })}
      title={title}
      className="ml-1 inline-flex size-[18px] items-center justify-center rounded-full bg-accent align-[1px] text-[11px] font-medium tabular-nums text-muted-foreground no-underline hover:bg-agent-soft hover:text-agent-ink"
    >
      {index + 1}
    </a>
  );
}

function Sources({ title, sources, numbered }: Readonly<{ title: string; sources: readonly KnowPageSource[]; numbered: boolean }>) {
  const copy = useI18n().t.weldknowAssistant.answer;
  const { day } = useKnowFormat();
  const colleagues = useColleagues();
  if (sources.length === 0) return null;
  return (
    <section aria-labelledby={SOURCES_ID} className="mt-6">
      <h2 id={SOURCES_ID} className="mb-2 text-sm font-medium">{title}</h2>
      <ol className="divide-y overflow-hidden rounded-2xl border bg-card">
        {sources.map((source, index) => (
          <li key={source.pageId} id={`${SOURCES_ID}-${index}`} className="relative flex items-start gap-3 px-4 py-3 target:bg-agent-soft hover:bg-accent/50">
            <span aria-hidden="true" className="mt-0.5 flex size-5 shrink-0 items-center justify-center text-[13px] tabular-nums text-muted-foreground">
              {numbered ? index + 1 : (source.icon ?? <FileText className="size-4" />)}
            </span>
            <div className="min-w-0 flex-1">
              <Link href={`/weldknow/page/${source.pageId}`} className="text-[15px] font-medium after:absolute after:inset-0">
                {source.title}
              </Link>
              {source.passage ? <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{source.passage}</p> : null}
              <p className="mt-1 text-[13px] text-muted-foreground">
                {[
                  source.spaceName,
                  colleagues.knows(source.keeper) ? fill(copy.keeper, { name: colleagues.name(source.keeper) }) : null,
                  fill(copy.changed, { date: day(source.updatedAt) }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Nobody wrote it down: who may know, or the person themselves. */
function WhoKnows({ question, people }: Readonly<{ question: string; people: readonly string[] }>) {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.answer;
  const router = useRouter();
  const { can } = usePermissions();
  const colleagues = useColleagues();
  const ask = useAskKnowColleague();
  const message = useMessageColleague();
  const [asked, setAsked] = useState<string | null>(null);
  const known = people.filter((id) => colleagues.knows(id));

  const pass = (to: string) =>
    ask.mutate(
      { question, to },
      {
        onSuccess: (made) => {
          setAsked(to);
          void message(to, made.id, question);
        },
        onError: (error) => toast.error(copy.askFailed, { description: error.message }),
      },
    );
  const myself = () =>
    ask.mutate(
      { question },
      {
        onSuccess: (made) => router.push(`/weldknow/questions?question=${made.id}`),
        onError: (error) => toast.error(copy.askFailed, { description: error.message }),
      },
    );

  return (
    <div role="status">
      {asked ? (
        <p className="text-[15px]">{fill(copy.asked, { name: colleagues.name(asked) })}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {known[0] ? (
            <Button disabled={ask.isPending} className="h-9 rounded-[10px]" onClick={() => pass(known[0]!)}>
              {fill(copy.askPerson, { name: colleagues.name(known[0]) })}
            </Button>
          ) : null}
          <PickColleague label={copy.askOther} disabled={ask.isPending} onPick={pass} />
          {can('knowledge:update') ? (
            <Button variant="outline" disabled={ask.isPending} className="h-9 rounded-[10px]" onClick={myself}>
              <Pencil aria-hidden="true" />
              {copy.myself}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** WeldAgent can look where the pages end: in the other apps, or doing something with the answer. */
function useAgentPrompt() {
  const navigate = useNavigate();
  if (!isModuleOffered('agent') || !isFeatureAvailable('assistant-ai')) return null;
  return (prompt: string) => void navigate({ to: '/new-chat', search: { prompt, conversation: undefined }, viewTransition: true });
}

/** The answer is wrong, so a page is: what it should be, told in their own words. */
function NotRight({ question }: Readonly<{ question: string }>) {
  const copy = useI18n().t.weldknowAssistant.answer;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  if (!usePermissions().can('knowledge:update') || !isKnowAssistantAiAvailable()) return null;
  if (!open) {
    return (
      <Button variant="ghost" size="sm" className="-ml-2.5 mt-4 text-muted-foreground" onClick={() => setOpen(true)}>
        {copy.wrong}
      </Button>
    );
  }
  return (
    <form
      className="mt-4 flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const said = words.trim();
        const told = encodeURIComponent(`${question} ${said}`);
        if (said) router.push(`/weldknow?tell=${told}`);
      }}
    >
      <Input autoFocus value={words} aria-label={copy.wrongHint} placeholder={copy.wrongHint} onChange={(event) => setWords(event.target.value)} />
      <Button type="submit" disabled={!words.trim()}>
        {copy.tell}
      </Button>
    </form>
  );
}

function Answered({ question, answer }: Readonly<{ question: string; answer: KnowAnswer }>) {
  const copy = useI18n().t.weldknowAssistant.answer;
  const agent = useAgentPrompt();
  const { next } = answer;
  return (
    <>
      <div className="space-y-3.5 text-base leading-[1.65]">
        {answer.parts.map((part, index) => (
          // The parts never change once they are here.
          <p key={index} className="whitespace-pre-wrap">
            {part.text}
            {part.sources.map((place) => (
              <SourceNumber key={place} index={place} title={answer.sources[place]?.title ?? ''} />
            ))}
          </p>
        ))}
      </div>
      <Sources title={copy.sources} sources={answer.sources} numbered />
      {next && agent ? (
        <div className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border p-4">
          <span aria-hidden="true">
            <AppIcon icon="weldagent" className="size-[22px]" />
          </span>
          <p className="min-w-0 flex-1 basis-60 text-[15px] font-medium">{next.label}</p>
          <Button size="sm" onClick={() => agent(next.prompt)}>
            {copy.next}
          </Button>
        </div>
      ) : null}
      <NotRight question={question} />
    </>
  );
}

function NoPage({ question, answer }: Readonly<{ question: string; answer: KnowAnswer }>) {
  const copy = useI18n().t.weldknowAssistant.answer;
  const agent = useAgentPrompt();
  return (
    <>
      <div className="rounded-2xl border bg-card p-5">
        <p className="text-lg font-medium">{copy.noneTitle}</p>
        <p className="mb-4 mt-1 text-[15px] text-muted-foreground">{copy.noneText}</p>
        <WhoKnows question={question} people={answer.people} />
        {agent ? (
          <Button variant="ghost" size="sm" className="-ml-2.5 mt-3 text-muted-foreground" onClick={() => agent(question)}>
            <Search aria-hidden="true" />
            {copy.elsewhere}
          </Button>
        ) : null}
      </div>
      <Sources title={copy.closest} sources={answer.sources} numbered={false} />
    </>
  );
}

/** What they told, as the changes it makes: a question like any other, on its own screen. */
function Telling({ text }: Readonly<{ text: string }>) {
  const { t, language } = useI18n();
  const copy = t.weldknowAssistant.answer;
  const router = useRouter();
  const { can } = usePermissions();
  const canTell = can('knowledge:update');
  const { mutate, error, reset } = useTellKnow();
  const started = useRef(false);
  const start = () =>
    mutate({ text, locale: language }, { onSuccess: (question) => router.replace(`/weldknow/questions?question=${question.id}`) });
  useEffect(() => {
    if (started.current || !canTell) return;
    started.current = true;
    start();
  });
  if (!canTell) return <p className="text-[15px]">{copy.cannotTell}</p>;
  if (error) {
    return (
      <ErrorState
        message={error.message || copy.failed}
        onRetry={() => {
          reset();
          start();
        }}
      />
    );
  }
  return <p className="animate-pulse text-[15px] text-muted-foreground">{copy.busyTelling}</p>;
}

function Back() {
  const { t } = useI18n();
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground">
      <Link href="/weldknow">
        <ArrowLeft aria-hidden="true" />
        {t.weldknowAssistant.menu.today}
      </Link>
    </Button>
  );
}

const TITLE = 'mb-5 mt-3 text-balance text-2xl font-semibold leading-tight tracking-tight';

/** `?tell=`: said on purpose, so nothing has to guess whether it is a question. */
export function TellView({ text }: Readonly<{ text: string }>) {
  return (
    <>
      <Back />
      <h1 className={TITLE}>{text}</h1>
      <div aria-live="polite">
        <Telling text={text} />
      </div>
    </>
  );
}

function AnswerBody({ question, answer }: Readonly<{ question: string; answer: KnowAnswer }>) {
  const { t } = useI18n();
  const telling = answer.telling ? <Telling text={question} /> : null;
  if (answer.answered) {
    return (
      <>
        {telling}
        <Answered question={question} answer={answer} />
      </>
    );
  }
  if (telling) return telling;
  if (answer.pagesOnly && answer.sources.length > 0) {
    return <Sources title={t.weldknowAssistant.answer.pagesOnly} sources={answer.sources} numbered={false} />;
  }
  return <NoPage question={question} answer={answer} />;
}

export function AnswerView({ question }: Readonly<{ question: string }>) {
  const { t, language } = useI18n();
  const copy = t.weldknowAssistant.answer;
  const query = useKnowAnswer({ question, locale: language });
  const answer = query.data;
  return (
    <>
      <Back />
      <h1 className={TITLE}>{question}</h1>
      <div aria-live="polite" aria-busy={query.isFetching}>
        {query.isFetching ? <p className="animate-pulse text-[15px] text-muted-foreground">{copy.busy}</p> : null}
        {!query.isFetching && query.error ? <ErrorState message={query.error.message || copy.failed} onRetry={() => void query.refetch()} /> : null}
        {!query.isFetching && answer ? <AnswerBody question={question} answer={answer} /> : null}
      </div>
    </>
  );
}
