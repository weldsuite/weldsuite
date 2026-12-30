/**
 * What a question is about, as a page to read behind it: the page with the line
 * marked, the two pages next to each other, or the page the assistant wrote.
 */
import type { ReactNode } from 'react';
import { FilePlus2 } from 'lucide-react';
import type { KnowEdit, KnowQuestion } from '@weldsuite/app-api-client/schemas/know-assistant';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { fill } from '@/components/weldagent/visuals/fill';
import { AssistantMessage } from '@/components/weldagent/chat/chat-message';
import { useKnowledgePage } from '@/hooks/queries/use-knowledge-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useColleagues, useKnowFormat } from '../assistant/format';
import { LineChange, PageLines } from '../assistant/page-lines';
import { SourceLine } from '../assistant/source-line';

function Paper({ title, subtitle, children }: Readonly<{ title: string; subtitle?: ReactNode; children: ReactNode }>) {
  return (
    <article className="mx-auto w-full max-w-[740px] px-6 pt-8">
      <h1 className="text-balance text-3xl font-bold leading-tight tracking-tight">{title}</h1>
      {subtitle ? <p className="mt-2 text-[13px] text-muted-foreground">{subtitle}</p> : null}
      <div className="mt-6">{children}</div>
    </article>
  );
}

/** When a page last changed and by whom, with the way to it. */
function PageInfo({ edit }: Readonly<{ edit: KnowEdit }>) {
  const copy = useI18n().t.weldknowAssistant.questions;
  const { day } = useKnowFormat();
  const colleagues = useColleagues();
  const date = day(edit.updatedAt);
  return (
    <>
      {colleagues.knows(edit.editedBy) ? fill(copy.updatedBy, { date, name: colleagues.name(edit.editedBy) }) : fill(copy.updated, { date })}
      {'. '}
      <Link href={`/weldknow/page/${edit.pageId}`} className="underline underline-offset-4">
        {copy.openPage}
      </Link>
    </>
  );
}

function Sources({ question }: Readonly<{ question: KnowQuestion }>) {
  const copy = useI18n().t.weldknowAssistant.questions;
  if (question.sources.length === 0) return null;
  return (
    <section aria-labelledby="know-sources" className="mt-8">
      <h2 id="know-sources" className="mb-2 text-sm font-medium">{copy.where}</h2>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
        {question.sources.map((source) => (
          <SourceLine key={`${source.app}:${source.title}:${source.at}`} source={source} />
        ))}
      </ul>
    </section>
  );
}

function PageWithEdits({ edits, compact }: Readonly<{ edits: readonly KnowEdit[]; compact?: boolean }>) {
  const query = useKnowledgePage(edits[0]?.pageId ?? '');
  const page = query.data?.data;
  if (!page) {
    if (query.isLoading) return <Skeleton className="h-40 w-full rounded-lg" />;
    return (
      <>
        {edits.map((edit) => (
          <LineChange key={`${edit.before}${edit.after}`} before={edit.before} after={edit.after} />
        ))}
      </>
    );
  }
  const lines = <PageLines blocks={page.contentJson} edits={edits} />;
  // As wide as the card, so the outline of a marked line is not cut off.
  return compact ? <div data-page-card className="-mx-4 max-h-80 overflow-y-auto px-4 pb-1">{lines}</div> : lines;
}

/** The edits page by page, in the order they came. */
export function byPage(edits: readonly KnowEdit[]): KnowEdit[][] {
  const pages = new Map<string, KnowEdit[]>();
  for (const edit of edits) pages.set(edit.pageId, [...(pages.get(edit.pageId) ?? []), edit]);
  return [...pages.values()];
}

function Conflict({ question }: Readonly<{ question: KnowQuestion }>) {
  const copy = useI18n().t.weldknowAssistant.questions;
  // The first edit is on page B, the second on page A.
  const pages = [...question.edits].reverse();
  return (
    <Paper title={question.text} subtitle={copy.twoPages}>
      <div className="grid gap-4 sm:grid-cols-2">
        {pages.map((edit) => (
          <section key={edit.pageId} className="rounded-2xl border bg-card p-4">
            <h2 className="font-medium">{edit.title}</h2>
            <p className="mb-3 mt-0.5 text-[13px] text-muted-foreground">
              <PageInfo edit={edit} />
            </p>
            <p className="rounded-lg bg-agent-soft px-3 py-2.5 text-[17px] font-medium leading-snug">{edit.before}</p>
          </section>
        ))}
      </div>
    </Paper>
  );
}

function Written({ question }: Readonly<{ question: KnowQuestion }>) {
  const copy = useI18n().t.weldknowAssistant.questions;
  const page = question.page;
  if (!page) return null;
  return (
    <Paper title={page.title} subtitle={fill(copy.newPage, { space: page.spaceName ?? '' })}>
      <AssistantMessage content={page.body} />
      <Sources question={question} />
    </Paper>
  );
}

export function QuestionView({ question }: Readonly<{ question: KnowQuestion }>) {
  const copy = useI18n().t.weldknowAssistant.questions;
  const colleagues = useColleagues();
  if (question.page) return <Written question={question} />;
  if (question.kind === 'conflict') return <Conflict question={question} />;
  if (question.kind === 'gap') {
    return (
      <Paper title={question.text} subtitle={question.askedBy ? fill(copy.askedBy, { name: colleagues.name(question.askedBy) }) : undefined}>
        <div className="flex items-start gap-3 rounded-2xl border border-dashed p-5">
          <FilePlus2 className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="text-[15px]">
            <p className="font-medium">{copy.gapTitle}</p>
            <p className="mt-0.5 text-muted-foreground">{copy.gapText}</p>
          </div>
        </div>
        <Sources question={question} />
      </Paper>
    );
  }
  const pages = byPage(question.edits);
  const [first] = pages;
  if (pages.length === 1 && first?.[0]) {
    return (
      <Paper title={first[0].title} subtitle={<PageInfo edit={first[0]} />}>
        <PageWithEdits edits={first} />
        <Sources question={question} />
      </Paper>
    );
  }
  return (
    <Paper title={question.text}>
      <div className="space-y-4">
        {pages.map((edits) => (
          <section key={edits[0]!.pageId} className="rounded-2xl border bg-card p-4">
            <h2 className="font-medium">{edits[0]!.title}</h2>
            <p className="mb-3 mt-0.5 text-[13px] text-muted-foreground">
              <PageInfo edit={edits[0]!} />
            </p>
            <PageWithEdits edits={edits} compact />
          </section>
        ))}
      </div>
      <Sources question={question} />
    </Paper>
  );
}
