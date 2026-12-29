/**
 * An invoice from one sentence (edition feature `books-assistant-ai`): the
 * person says who and what, the draft fills the screen as it will print, and
 * the next sentence changes it. It goes to the customer only through the
 * send dialog, with the person's yes.
 */
import { useState, type ReactNode } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { AppIcon } from '@/components/app-icon';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { LeadIsland, type LeadAction } from '@/components/weldagent/work/lead-island';
import { useAccountingInvoice } from '@/hooks/queries/use-accounting-queries';
import { isBooksAssistantAiAvailable, useInvoiceFromSentence } from '@/hooks/queries/use-weldbooks-assistant-queries';
import type { InvoiceIdea, InvoiceLineReason } from '@/lib/api/domains/weldbooks-assistant';
import type { InvoiceWithTax } from '@/lib/api/domains/weldbooks-sales-tax-preview';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { fill } from '../../today/question-model';
import { InvoicePreview, type InvoicePreviewValues } from '../components/invoice-preview';
import { SendInvoiceDialog } from '../components/send-invoice-dialog';
import { reasonText, storedCalculation } from './invoice-words';

type Question = Extract<InvoiceIdea, { ask: string }>;

function previewValues(invoice: InvoiceWithTax): InvoicePreviewValues {
  return {
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    reference: invoice.reference ?? undefined,
    notes: invoice.notes ?? undefined,
    currency: invoice.currency ?? undefined,
    templateId: invoice.templateId,
    billingAddress: (invoice.billingAddress ?? undefined) as InvoicePreviewValues['billingAddress'],
    items: invoice.items.map((item) => ({
      description: item.description,
      quantity: item.quantity ?? undefined,
      unitPrice: item.unitPrice,
      unit: item.unit ?? undefined,
      discountPercent: item.discountPercent ?? undefined,
      taxRateId: item.taxRateId,
    })),
  };
}

/** What a sentence did: made or changed the draft, or needs one more answer. */
function useSaying(invoiceId: string | undefined) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.say;
  const navigate = useNavigate();
  const make = useInvoiceFromSentence();
  const [words, setWords] = useState('');
  const [question, setQuestion] = useState<Question | null>(null);
  const [why, setWhy] = useState<readonly InvoiceLineReason[]>([]);
  const [noPrice, setNoPrice] = useState<readonly string[]>([]);
  const say = (text: string, contactId?: string) => {
    setWords(text);
    make.mutate(
      { text, contactId, invoiceId },
      {
        onSuccess: (idea) => {
          if ('ask' in idea) {
            setQuestion(idea);
            return;
          }
          setQuestion(null);
          // Every write gives the lines new ids: the reasons that still hold come with the answer.
          setWhy(idea.why);
          setNoPrice(idea.noPrice);
          void navigate({ to: '/weldbooks/invoices/say', search: { invoice: idea.invoiceId }, replace: true });
        },
        onError: (error) => toast.error(copy.failed, { description: error instanceof Error ? error.message : undefined }),
      },
    );
  };
  return { say, words, question, why, noPrice, busy: make.isPending };
}

function questionView(question: Question, copy: ReturnType<typeof useI18n>['t']['weldbooksAssistant']['say'], pick: (contactId: string) => void) {
  const name = question.choices[0]?.name ?? '';
  if (question.ask !== 'customer') return { headline: fill(copy.ask[question.ask], { name }), detail: copy.askDetail[question.ask], actions: [] };
  const several = question.choices.length > 0;
  return {
    headline: several ? copy.ask.which : copy.ask.customer,
    detail: several ? undefined : copy.askDetail.customer,
    actions: question.choices.map((choice): LeadAction => ({ label: choice.name, onSelect: () => pick(choice.contactId), plain: true })),
  };
}

function Draft({ invoice }: Readonly<{ invoice: InvoiceWithTax }>) {
  const { t } = useI18n();
  return (
    <InvoicePreview
      values={previewValues(invoice)}
      invoice={invoice}
      customer={{ name: invoice.contactName ?? '', email: invoice.contactEmail ?? '' }}
      calculation={storedCalculation(invoice)}
      numberPlaceholder={t.accounting.invoiceForm.numberOnSave}
    />
  );
}

export default function SayInvoicePage() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.say;
  const { invoice: invoiceId } = useSearch({ from: '/weldbooks/invoices/say/' });
  const { formatMoney, formatDate, formatNumber } = useWeldbooksFormat();
  const router = useRouter();
  const mayWrite = useCan('invoices:create');
  const mayChange = useCan('invoices:update');
  const saying = useSaying(invoiceId);
  const query = useAccountingInvoice(invoiceId ?? '');
  const [sending, setSending] = useState(false);

  if (!isBooksAssistantAiAvailable()) return <EditionUnavailablePage />;

  const invoice = invoiceId ? (query.data?.data as InvoiceWithTax | undefined) : undefined;
  const isDraft = invoice?.status === 'draft';
  const name = invoice?.contactName ?? '';

  function draftView(draft: InvoiceWithTax) {
    const format = { date: formatDate, number: formatNumber };
    const reasons = saying.why.map((reason) =>
      reasonText(reason, draft.items.find((item) => item.id === reason.lineId)?.quantity ?? null, copy, format),
    );
    const open = saying.noPrice.length > 0 ? fill(copy.noPrice, { what: saying.noPrice.join(', ') }) : null;
    return {
      headline: fill(copy.ready, { name, amount: formatMoney(draft.total, draft.currency) }),
      detail: [open, ...reasons].filter(Boolean).join(' ') || copy.readyDetail,
      actions: [
        { label: copy.send, onSelect: () => setSending(true), blocked: open ? copy.priceFirst : undefined },
        { label: copy.edit, onSelect: () => router.push(`/weldbooks/invoices/${draft.id}/edit`) },
      ] as LeadAction[],
    };
  }

  function view(): { headline: string; detail?: string; actions: LeadAction[] } {
    if (saying.question) return questionView(saying.question, copy, (contactId) => saying.say(saying.words, contactId));
    if (!invoice) return { headline: copy.start, detail: copy.startDetail, actions: [] };
    if (isDraft) return draftView(invoice);
    return {
      headline: fill(copy.sent, { name }),
      detail: copy.sentDetail,
      actions: [{ label: copy.another, onSelect: () => router.push('/weldbooks/invoices/say') }],
    };
  }

  let body: ReactNode = null;
  if (invoice) body = <Draft invoice={invoice} />;
  else if (invoiceId && query.isError) body = <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />;
  else if (invoiceId) {
    body = (
      <ScreenSkeleton className="mx-auto max-w-[820px]">
        <SectionCardSkeleton lines={8} />
      </ScreenSkeleton>
    );
  }

  const shown = view();
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className="flex min-h-[53px] shrink-0 items-center gap-2.5 border-b px-4 py-2 md:px-6">
        <span aria-hidden="true" className="shrink-0">
          <AppIcon icon="weldbooks" className="size-6" />
        </span>
        <h1 className="min-w-0 truncate text-[15px] font-medium">{copy.title}</h1>
        {saying.words ? <span className="min-w-0 truncate text-sm text-muted-foreground">{fill(copy.youSaid, { text: saying.words })}</span> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto bg-muted/40 px-4 pb-80 pt-6">{body}</div>
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center sm:bottom-6 [&>*]:pointer-events-auto">
        <LeadIsland
          headline={shown.headline}
          detail={shown.detail}
          actions={shown.actions}
          busy={saying.busy}
          onSay={mayWrite && mayChange && (!invoice || isDraft) ? (text) => saying.say(text) : undefined}
          sayPlaceholder={invoice ? copy.changePlaceholder : copy.startPlaceholder}
        />
      </div>
      {invoice && sending ? (
        <SendInvoiceDialog
          invoiceId={invoice.id}
          invoiceNumber={invoice.invoiceNumber}
          contactEmail={invoice.contactEmail}
          isDraft={isDraft}
          open={sending}
          onOpenChange={setSending}
        />
      ) : null}
    </div>
  );
}
