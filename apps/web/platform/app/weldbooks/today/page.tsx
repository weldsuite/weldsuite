/**
 * WeldBooks' Today: what needs a person now, in order, and what was done
 * without one. The figures and charts stay on the dashboard.
 */
import { useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  CheckCircle2,
  CircleHelp,
  Copy,
  FileCheck2,
  FileClock,
  Landmark,
  MailWarning,
  Percent,
  ReceiptText,
  Unlink,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { AppIcon } from '@/components/app-icon';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { ReadyList, type ReadyItem } from '@/components/home/ready-list';
import { WorkBars } from '@/components/home/work-bars';
import { useObjectPanelUrlSync } from '@/components/object-panel';
import { AgentChatInput } from '@/components/weldagent/agent-chat-input';
import { useAccountingDashboard, useAccountingVatReturns } from '@/hooks/queries/use-accounting-queries';
import {
  isBooksAssistantAvailable,
  useAssistantQuestions,
  useDoneForYou,
} from '@/hooks/queries/use-weldbooks-assistant-queries';
import { isSepaBatchesAvailable } from '@/hooks/queries/use-weldbooks-receipts-queries';
import { useTodoSummary } from '@/hooks/queries/use-weldbooks-todo-queries';
import { TODO_KINDS, type TodoKind, type TodoKindSummary } from '@/lib/api/domains/weldbooks';
import type { AssistantQuestion, AssistantQuestions } from '@/lib/api/domains/weldbooks-assistant';
import { useUser } from '@/lib/auth';
import { isFeatureAvailable, isModuleOffered } from '@/lib/edition';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { returnToFile } from '../vat/steps/vat-steps';
import { todoKindAction } from '../to-process/todo-targets';
import { DoneRow } from './done/page';
import { AnswersToReview } from './answers-to-review';
import { fill, questionText, type AssistantCopy } from './question-model';
import { AssistantSettingsLink } from './settings-link';

/** The kinds Today lists: bank lines are the questions, and missing receipts can wait for To process. */
export type ReadyKind = Exclude<TodoKind, 'bank_lines' | 'missing_receipts'>;

const DONE_SHOWN = 3;
/** Payments in the small picture beside the questions. */
const PICTURE_ROWS = 5;

const KIND_ICONS: Record<ReadyKind, LucideIcon> = {
  vat_return: Percent,
  bank_feeds: Landmark,
  questions: CircleHelp,
  invoices_overdue: FileClock,
  invoices_undelivered: MailWarning,
  bills_due: Wallet,
  bills_to_approve: FileCheck2,
  documents: ReceiptText,
  duplicates: Copy,
  unapplied_credit: Unlink,
};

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
      })}{' '}
      <Link href="/weldbooks/today/ahead" className="text-foreground underline-offset-4 hover:underline">
        {t.weldbooksAssistant.ahead.link}
      </Link>
    </p>
  );
}

/** What the books found, as the lines of "Ready for you": the questions first. */
function useReadyLines(questions: AssistantQuestions | undefined, ready: ReturnType<typeof readyKinds>): ReadyItem[] {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.today;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const locale = getLocale();
  const hasVat = ready.some(([kind]) => kind === 'vat_return');
  const returns = useAccountingVatReturns({ enabled: hasVat });
  const vat = hasVat ? returnToFile(returns.data?.data ?? []) : null;
  /** The kinds the agent leads through; the others open their list. */
  const stepsFor = (kind: ReadyKind) => {
    if (kind === 'vat_return' && vat) return { href: `/weldbooks/vat/${vat.id}/steps`, action: t.weldbooksAssistant.vat.start };
    if (kind === 'bills_due' && isSepaBatchesAvailable()) return { href: '/weldbooks/today/pay', action: t.weldbooksAssistant.pay.look };
    return null;
  };
  const items: ReadyItem[] = ready.map(([kind, summary]) => {
    const Icon = KIND_ICONS[kind];
    const steps = stepsFor(kind);
    return {
      key: `books:${kind}`,
      app: 'weldbooks',
      icon: (
        <span className="flex size-6 items-center justify-center">
          <Icon className="size-[18px] text-muted-foreground" />
        </span>
      ),
      title: plural(summary.count, copy.items[kind], locale),
      source:
        summary.amount && !summary.mixedCurrency
          ? togetherText(summary.count, formatMoney(summary.amount, summary.currency), copy)
          : undefined,
      // Without the items the action opens the list; one page per kind would be a request per row.
      href: steps?.href ?? todoKindAction(kind, summary.count, [], t.weldbooksConnected.todo)?.href ?? '/weldbooks/to-process',
      action: steps?.action ?? copy.open,
    };
  });
  const first = questions?.questions[0];
  if (questions && questions.mine > 0) {
    items.unshift({
      key: 'books:payments',
      app: 'weldbooks',
      title: plural(questions.mine, copy.questionsTitle, locale),
      detail: copy.questionsHint,
      source: first
        ? questionText(first, t.weldbooksAssistant.questions, { money: (amount, currency) => formatMoney(amount, currency), date: formatDate })
        : undefined,
      picture: picture(questions.questions),
      href: '/weldbooks/today/questions',
      action: plural(questions.mine, copy.questionsAction, locale),
    });
  }
  return items;
}

function togetherText(count: number, amount: string, copy: AssistantCopy['today']): string {
  return count > 1 ? fill(copy.together, { amount }) : amount;
}

/** The first payments by size, the one that comes up first in the agent's colour. */
function picture(questions: readonly AssistantQuestion[]): ReactNode {
  if (questions.length < 2) return undefined;
  const values = questions.slice(0, PICTURE_ROWS).map((question) => Math.round(Math.abs(Number(question.line.amount))));
  return <WorkBars bars={{ values, marked: new Set([0]) }} />;
}

function DoneList() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.today;
  const { data, isError } = useDoneForYou('all');
  if (isError && !data) return null;
  if (!data) return <SectionCardSkeleton lines={3} />;
  return (
    <section aria-labelledby="books-done" className="mb-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="books-done" className="flex items-center gap-2 text-sm font-medium">
          <span aria-hidden="true">
            <AppIcon icon="weldagent" className="size-4" />
          </span>
          {copy.doneTitle}
        </h2>
        {data.total > 0 ? (
          <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground">
            <Link href="/weldbooks/today/done">{copy.doneAction}</Link>
          </Button>
        ) : null}
      </div>
      <div className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
        <p className="px-5 py-3 text-[15px] font-medium leading-snug">
          {data.total > 0 ? plural(data.total, copy.doneHint, getLocale()) : copy.doneNone}
        </p>
        {data.total > 0 ? (
          <ul className="border-t">
            {data.items.slice(0, DONE_SHOWN).map((item) => (
              <DoneRow key={item.id} item={item} busy={false} />
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

/** Anything else goes to the agent in the person's own words, as on Home. */
function AskAgent() {
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  if (!isModuleOffered('agent') || !isFeatureAvailable('assistant-ai')) return null;
  const ask = (text: string) => {
    const prompt = text.trim();
    if (prompt) void navigate({ to: '/new-chat', search: { prompt, conversation: undefined }, viewTransition: true });
  };
  return (
    <div className="shrink-0 px-6 pb-[13px]">
      <div className="weldagent-composer-vt mx-auto w-full max-w-3xl">
        <AgentChatInput value={input} onChange={setInput} onSubmit={ask} variant="stacked" />
      </div>
    </div>
  );
}

export default function WeldbooksTodayPage() {
  useObjectPanelUrlSync('/weldbooks/today');
  const { user } = useUser();
  const canBank = useCan('banking:read');
  const summary = useTodoSummary();
  const questions = useAssistantQuestions(true, { enabled: canBank });

  if (!isBooksAssistantAvailable()) return <EditionUnavailablePage />;

  return <Today name={user?.firstName?.trim()} canBank={canBank} summary={summary} questions={questions} />;
}

function Today({
  name,
  canBank,
  summary,
  questions,
}: Readonly<{
  name: string | undefined;
  canBank: boolean;
  summary: ReturnType<typeof useTodoSummary>;
  questions: ReturnType<typeof useAssistantQuestions>;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.today;
  const ready = readyKinds(summary.data?.kinds);
  const items = useReadyLines(questions.data, ready);
  const known = Boolean(summary.data) && (!canBank || questions.data !== undefined || questions.isError);
  const greeting = greetingFor(new Date().getHours(), copy.greeting);

  let body: ReactNode;
  if (summary.isError && !summary.data) {
    body = <ErrorState message={copy.loadFailed} onRetry={() => void summary.refetch()} />;
  } else if (known) {
    body = (
      <>
        {items.length > 0 ? (
          <ReadyList items={items} />
        ) : (
          <p className="mb-6 flex items-center gap-2 rounded-2xl border bg-card px-5 py-4 text-[15px]">
            <CheckCircle2 className="size-5 shrink-0 text-agent-ink" aria-hidden="true" />
            <span>
              {copy.allDone} <span className="text-muted-foreground">{copy.readyEmpty}</span>
            </span>
          </p>
        )}
        {canBank ? <AnswersToReview /> : null}
        {canBank ? <DoneList /> : null}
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
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-3 pt-6">
        <div className="mx-auto w-full max-w-3xl">
          <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-80 space-y-1">
              <h1 className="text-[29px] font-medium leading-tight tracking-tight">{name ? `${greeting}, ${name}` : greeting}</h1>
              <CashLine />
            </div>
            <AssistantSettingsLink />
          </header>
          {body}
        </div>
      </div>
      <AskAgent />
    </div>
  );
}
