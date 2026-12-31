/**
 * WeldKnow opens on Today: what waits for the person, what was done without
 * them, and one field to ask something or to tell something once. `?ask=` is
 * the answer to a question and `?tell=` what somebody tells, so Back and a link both work.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { CalendarCheck, CheckCircle2, CircleHelp, FilePen, MessageSquareReply, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import type { KnowDone, KnowToday } from '@weldsuite/app-api-client/schemas/know-assistant';
import { AssistantComposer } from '@/components/app-assistant/composer';
import { AppIcon } from '@/components/app-icon';
import { ReadyList, type ReadyItem } from '@/components/home/ready-list';
import { fill } from '@/components/weldagent/visuals/fill';
import {
  isKnowAssistantAiAvailable,
  useAnswerKnowQuestion,
  useCheckKnowPage,
  useKnowLook,
  useKnowToday,
  useUndoKnowDone,
} from '@/hooks/queries/use-know-assistant-queries';
import { useUser } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter, useSearchParams } from '@/lib/router';
import { doneWhat, doneWhy } from '../assistant/done-text';
import { greetingFor, useColleagues, useKnowFormat } from '../assistant/format';
import { WeldKnowTodaySkeleton } from '../skeletons';
import { AnswerView, TellView } from './answer-view';
import { FirstDay } from './first-day';

function icon(Icon: typeof FilePen) {
  return (
    <span className="flex size-6 items-center justify-center">
      <Icon className="size-[18px] text-muted-foreground" />
    </span>
  );
}

/** A page of theirs nobody looked at for half a year. */
function usePageToCheck(page: KnowToday['check']): ReadyItem | null {
  const copy = useI18n().t.weldknowAssistant.today;
  const { day } = useKnowFormat();
  const check = useCheckKnowPage();
  if (!page) return null;
  const right = (yes: boolean, onSuccess?: () => void) =>
    check.mutate({ pageId: page.pageId, right: yes }, { onSuccess, onError: (error) => toast.error(copy.checkFailed, { description: error.message }) });
  return {
    key: `know:check:${page.pageId}`,
    app: 'weldknow',
    title: page.line ? fill(copy.checkTitle, { line: page.line }) : fill(copy.checkTitlePlain, { title: page.title }),
    source: fill(copy.checkSource, { title: page.title, date: day(page.at) }),
    icon: icon(CalendarCheck),
    onAction: () => right(true, () => toast.success(copy.checked, { action: { label: copy.undo, onClick: () => right(false) } })),
    busy: check.isPending,
    action: copy.checkAction,
    more: { label: copy.checkOpen, href: `/weldknow/page/${page.pageId}` },
  };
}

function useReadyItems(data: KnowToday): ReadyItem[] {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.today;
  const { plural } = useKnowFormat();
  const colleagues = useColleagues();
  const page = usePageToCheck(data.check);
  const seen = useAnswerKnowQuestion();
  const items: ReadyItem[] = [];
  const href = (id: string) => `/weldknow/questions?question=${id}`;

  const drafts = data.questions.filter((question) => question.kind === 'draft');
  const asked = data.questions.filter((question) => question.kind !== 'draft');
  const [first] = asked;
  if (first) {
    items.push({
      key: 'know:questions',
      app: 'weldknow',
      title: asked.length === 1 ? first.text : plural(asked.length, copy.questionsTitle),
      detail: asked.length === 1 ? undefined : copy.questionsText,
      source: asked.length === 1 ? first.sources[0]?.title : first.text,
      icon: icon(CircleHelp),
      href: href(first.id),
      action: asked.length === 1 ? copy.questionAction : copy.questionsAction,
    });
  }
  for (const question of data.told) {
    items.push({
      key: `know:told:${question.id}`,
      app: 'weldknow',
      title: fill(copy.toldTitle, { name: colleagues.name(question.outcome?.by), question: question.text }),
      icon: icon(MessageSquareReply),
      href: question.outcome?.pageId ? `/weldknow/page/${question.outcome.pageId}` : '/weldknow/done',
      action: copy.toldAction,
      onDismiss: () => seen.mutate({ id: question.id, input: { how: 'seen' } }),
    });
  }
  for (const draft of drafts) {
    items.push({
      key: `know:draft:${draft.id}`,
      app: 'weldknow',
      title: draft.text,
      source: draft.sources.map((source) => source.title).join(', '),
      icon: icon(FilePen),
      href: href(draft.id),
      action: copy.draftAction,
    });
  }
  return page ? [...items, page] : items;
}

function DoneSection({ done }: Readonly<{ done: readonly KnowDone[] }>) {
  const { t } = useI18n();
  const copy = t.weldknowAssistant;
  const { can } = usePermissions();
  const undo = useUndoKnowDone();
  if (done.length === 0) return null;
  const takeBack = (item: KnowDone) =>
    undo.mutate([item.id], {
      onSuccess: () => toast.success(copy.done.undoneToast),
      onError: (error) => toast.error(copy.done.undoFailed, { description: error.message }),
    });
  return (
    <section aria-labelledby="know-done" className="mb-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="know-done" className="flex items-center gap-2 text-sm font-medium">
          <span aria-hidden="true">
            <AppIcon icon="weldagent" className="size-4" />
          </span>
          {copy.today.doneTitle}
        </h2>
        <Link href="/weldknow/done" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          {copy.today.seeAll}
        </Link>
      </div>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card text-card-foreground">
        {done.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 pl-5 pr-3">
            <CheckCircle2 className="size-4 shrink-0 text-agent-ink" aria-hidden="true" />
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm">{doneWhat(item, copy.done)}</p>
              <p className="text-[13px] text-muted-foreground">{doneWhy(item, copy.done)}</p>
            </div>
            {item.undone ? <span className="pr-2 text-sm text-muted-foreground">{copy.done.undone}</span> : null}
            {item.canUndo && !item.undone && can('knowledge:update') ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={undo.isPending}
                aria-label={fill(copy.done.undoFor, { what: doneWhat(item, copy.done) })}
                onClick={() => takeBack(item)}
              >
                {copy.done.undo}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Looks for what is new once, when Today says it is time; says so meanwhile. */
function useLook(due: boolean): boolean {
  const { language } = useI18n();
  const { mutate, isPending } = useKnowLook();
  const started = useRef(false);
  useEffect(() => {
    if (!due || started.current) return;
    started.current = true;
    mutate(language);
  }, [due, language, mutate]);
  return isPending;
}

function TodayBody({ data }: Readonly<{ data: KnowToday }>) {
  const copy = useI18n().t.weldknowAssistant.today;
  const items = useReadyItems(data);
  const looking = useLook(data.lookDue && !data.empty);
  if (data.empty && data.questions.length === 0) return <FirstDay />;
  return (
    <>
      {items.length > 0 ? (
        <ReadyList items={items} />
      ) : (
        <p className="mb-6 flex items-center gap-2 rounded-2xl border bg-card px-5 py-4 text-[15px]">
          <CheckCircle2 className="size-5 shrink-0 text-agent-ink" aria-hidden="true" />
          <span>
            {copy.allDone} <span className="text-muted-foreground">{copy.allDoneHint}</span>
          </span>
        </p>
      )}
      <DoneSection done={data.done} />
      {/* Always there, so a screen reader says it when the look starts. */}
      <p role="status" className="min-h-5 text-[13px] text-muted-foreground">
        {looking && isKnowAssistantAiAvailable() ? <span className="animate-pulse">{copy.looking}</span> : null}
      </p>
    </>
  );
}

function Summary({ data }: Readonly<{ data: KnowToday }>) {
  const copy = useI18n().t.weldknowAssistant.today;
  const { plural } = useKnowFormat();
  const { answered, unanswered } = data.answers;
  if (data.empty) return null;
  const parts = [
    answered > 0 ? plural(answered, copy.answered) : null,
    answered > 0 && unanswered > 0 ? plural(unanswered, copy.unanswered) : null,
  ].filter(Boolean);
  return <p className="text-sm text-muted-foreground">{parts.length > 0 ? parts.join(' ') : copy.quiet}</p>;
}

function Home() {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.today;
  const { user } = useUser();
  const { can } = usePermissions();
  const query = useKnowToday();
  if (!query.data && !query.isError) return <WeldKnowTodaySkeleton />;
  const name = user?.firstName?.trim();
  const greeting = greetingFor(new Date().getHours(), copy.greeting);
  let body: ReactNode;
  if (query.data) body = <TodayBody data={query.data} />;
  else body = <ErrorState message={t.weldknowAssistant.common.loadFailed} onRetry={() => void query.refetch()} />;
  return (
    <>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-[29px] font-medium leading-tight tracking-tight">{name ? `${greeting}, ${name}` : greeting}</h1>
          {query.data ? <Summary data={query.data} /> : null}
        </div>
        {can('knowledge:manage') ? (
          <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
            <Link href="/settings/apps/weldknow">
              <SlidersHorizontal aria-hidden="true" />
              {copy.whatIMayDo}
            </Link>
          </Button>
        ) : null}
      </header>
      {body}
    </>
  );
}

export default function WeldKnowTodayPage() {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.today;
  const router = useRouter();
  const params = useSearchParams();
  const asked = params.get('ask')?.trim();
  const told = params.get('tell')?.trim();
  const scroller = useRef<HTMLDivElement>(null);
  // In braces: `scrollTo` answers with a promise in newer browsers, and an effect may not.
  useEffect(() => {
    scroller.current?.scrollTo?.({ top: 0 });
  }, [asked, told]);
  let body: ReactNode = <Home />;
  if (told) body = <TellView key={told} text={told} />;
  else if (asked) body = <AnswerView key={asked} question={asked} />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-6 pb-3 pt-6">
        <div className="mx-auto w-full max-w-3xl">{body}</div>
      </div>
      <div className="shrink-0 px-6 pb-[13px]">
        <div className="mx-auto w-full max-w-3xl">
          <AssistantComposer
            placeholder={isKnowAssistantAiAvailable() ? copy.composer : copy.composerSearch}
            onSubmit={(text) => router.push(`/weldknow?ask=${encodeURIComponent(text)}`)}
          />
        </div>
      </div>
    </div>
  );
}
