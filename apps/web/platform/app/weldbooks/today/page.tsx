/**
 * WeldBooks' Today: what needs a person now, in order, and what was done
 * without one. The figures and charts stay on the dashboard.
 */
import type { ReactNode } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { useObjectPanelUrlSync } from '@/components/object-panel';
import { useAccountingDashboard } from '@/hooks/queries/use-accounting-queries';
import {
  isBooksAssistantAvailable,
  useAssistantQuestions,
  useDoneForYou,
} from '@/hooks/queries/use-weldbooks-assistant-queries';
import { useTodoSummary } from '@/hooks/queries/use-weldbooks-todo-queries';
import { TODO_KINDS, type TodoKind, type TodoKindSummary } from '@/lib/api/domains/weldbooks';
import { useUser } from '@/lib/auth';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { todoKindAction } from '../to-process/todo-targets';
import { DoneRow } from './done/page';
import { fill, type AssistantCopy } from './question-model';
import { AssistantSettingsLink } from './settings-link';

/** The kinds Today lists: bank lines are the questions, and missing receipts can wait for To process. */
export type ReadyKind = Exclude<TodoKind, 'bank_lines' | 'missing_receipts'>;

const DONE_SHOWN = 3;

export function readyKinds(kinds: Partial<Record<TodoKind, TodoKindSummary>> | undefined): Array<[ReadyKind, TodoKindSummary]> {
  const out: Array<[ReadyKind, TodoKindSummary]> = [];
  for (const kind of TODO_KINDS) {
    const summary = kinds?.[kind];
    if (kind === 'bank_lines' || kind === 'missing_receipts' || !summary || summary.count <= 0) continue;
    out.push([kind, summary]);
  }
  return out;
}

export function greetingFor(hour: number, copy: AssistantCopy['today']['greeting']): string {
  if (hour < 12) return copy.morning;
  return hour < 18 ? copy.afternoon : copy.evening;
}

/** What is in the bank, and what still comes in and goes out; nothing for who may not see the figures. */
function CashLine() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.today;
  const { formatMoney } = useWeldbooksFormat();
  const { data } = useAccountingDashboard();
  const dashboard = data?.data;
  if (dashboard?.cashBalance === undefined) return null;
  const receive = Number(dashboard.receivables?.outstanding ?? 0);
  const pay = Number(dashboard.payables?.outstanding ?? 0);
  return (
    <p className="text-sm text-muted-foreground">
      {fill(receive > 0 || pay > 0 ? copy.cashNet : copy.cash, {
        amount: formatMoney(dashboard.cashBalance),
        receive: formatMoney(receive),
        pay: formatMoney(pay),
      })}
    </p>
  );
}

function ReadyRow({ kind, summary }: Readonly<{ kind: ReadyKind; summary: TodoKindSummary }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.today;
  const { formatMoney } = useWeldbooksFormat();
  // Without the items the action opens the list; one page per kind would be a request per row.
  const action = todoKindAction(kind, summary.count, [], t.weldbooksConnected.todo);
  const amount = summary.amount && !summary.mixedCurrency ? formatMoney(summary.amount, summary.currency) : null;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-28">
        <p className="font-medium">{copy.items[kind]}</p>
        <p className="text-sm text-muted-foreground">{plural(summary.count, copy.count, getLocale())}</p>
      </div>
      {amount ? <span className="text-sm font-medium tabular-nums">{amount}</span> : null}
      <Button variant="outline" size="sm" asChild>
        <Link href={action?.href ?? '/weldbooks/to-process'} aria-label={`${copy.open}: ${copy.items[kind]}`}>
          {copy.open}
        </Link>
      </Button>
    </li>
  );
}

function DoneCard() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.today;
  const { data, isError } = useDoneForYou('all');
  if (isError && !data) return null;
  if (!data) return <SectionCardSkeleton lines={3} />;
  return (
    <SectionCard
      title={copy.doneTitle}
      description={data.total > 0 ? plural(data.total, copy.doneHint, getLocale()) : copy.doneNone}
      action={
        data.total > 0 ? (
          <Button variant="ghost" size="sm" asChild>
            <Link href="/weldbooks/today/done">
              {copy.doneAction}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        ) : null
      }
    >
      {data.total > 0 ? (
        <ul className="-my-3 divide-y">
          {data.items.slice(0, DONE_SHOWN).map((item) => (
            <DoneRow key={item.id} item={item} busy={false} />
          ))}
        </ul>
      ) : null}
    </SectionCard>
  );
}

function QuestionsCard({ count }: Readonly<{ count: number }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.today;
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60 space-y-1">
          <h2 className="font-semibold">{plural(count, copy.questionsTitle, getLocale())}</h2>
          <p className="text-sm text-muted-foreground">{copy.questionsHint}</p>
        </div>
        <Button asChild>
          <Link href="/weldbooks/today/questions">{copy.questionsAction}</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

function ReadyCard({ ready }: Readonly<{ ready: ReturnType<typeof readyKinds> }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.today;
  return (
    <SectionCard title={copy.readyTitle}>
      {ready.length > 0 ? (
        <ul className="-my-3 divide-y">
          {ready.map(([kind, kindSummary]) => (
            <ReadyRow key={kind} kind={kind} summary={kindSummary} />
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          {copy.readyEmpty}
        </p>
      )}
    </SectionCard>
  );
}

export default function WeldbooksTodayPage() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.today;
  useObjectPanelUrlSync('/weldbooks/today');
  const { user } = useUser();
  const canBank = useCan('banking:read');
  const summary = useTodoSummary();
  const questions = useAssistantQuestions(true, { enabled: canBank });
  const locale = getLocale();

  if (!isBooksAssistantAvailable()) return <EditionUnavailablePage />;

  const ready = readyKinds(summary.data?.kinds);
  const mine = questions.data?.mine ?? 0;
  const known = Boolean(summary.data) && (!canBank || questions.data !== undefined || questions.isError);
  // One thing per kind to file or open, and one per question: that is how many times a person has to act.
  const waiting = mine + ready.reduce((sum, [, kind]) => sum + kind.count, 0);
  const name = user?.firstName?.trim();
  const greeting = greetingFor(new Date().getHours(), copy.greeting);

  let body: ReactNode;
  if (summary.isError && !summary.data) {
    body = <ErrorState message={copy.loadFailed} onRetry={() => void summary.refetch()} />;
  } else if (known) {
    body = (
      <>
        {mine > 0 ? <QuestionsCard count={mine} /> : null}
        <ReadyCard ready={ready} />
        {canBank ? <DoneCard /> : null}
      </>
    );
  } else {
    body = (
      <ScreenSkeleton className="space-y-6">
        <SectionCardSkeleton lines={4} />
        <SectionCardSkeleton lines={3} />
      </ScreenSkeleton>
    );
  }

  return (
    <PageColumn className="space-y-6 py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold leading-tight">{name ? `${greeting}, ${name}` : greeting}</h1>
          {known ? <p>{waiting > 0 ? plural(waiting, copy.waiting, locale) : copy.allDone}</p> : null}
          <CashLine />
        </div>
        <AssistantSettingsLink />
      </header>
      {body}
    </PageColumn>
  );
}
