/**
 * WeldCommerce → Orders → an order from an email: paste or drop what they sent,
 * check what was read, answer what is not certain, and place it. Nothing is
 * stored until the order is placed.
 */
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { AssistantDock } from '@/components/app-assistant/dock';
import { RecordSelectionModal, type SelectableRecord } from '@/components/objects/_shared/record-selection-modal';
import { UnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
import { LeadIsland, type LeadAction } from '@/components/weldagent/work/lead-island';
import { isCommerceAiAvailable, useChangeOrderIdea, useOrderIdea } from '@/hooks/queries/use-commerce-assistant-queries';
import { useCreateCommerceOrder } from '@/hooks/queries/use-commerce-orders-queries';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { dayMonth } from '../../lib/assistant-format';
import type { AssistantCopy } from '../../lib/assistant-text';
import { SourceInput, type ReadSource } from '../../lib/file-source';
import { errorMessage, fill } from '../../lib/text';
import { DraftOrder, SourceText } from './draft-view';
import { isReadableFile, nextQuestion, toDraft, toOrderInput, withItem, type Draft, type DraftCustomer, type DraftLine, type Pending } from './model';

function BackLink() {
  const { t } = useI18n();
  return (
    <Link href="/weldcommerce/orders" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4" aria-hidden="true" />
      {t.weldcommerceAssistant.common.back}
    </Link>
  );
}

type Copy = AssistantCopy['fromText'];

/** What the island asks, with the answers a person can press. */
interface Asked {
  headline: string;
  detail?: string;
  actions: LeadAction[];
}

/** Who the order is for: the customers it may be, another one, or just the name. */
function askCustomer(idea: Draft['idea'], copy: Copy, on: { choose: (customer: DraftCustomer) => void; find: () => void }): Asked {
  const { customerCandidates, sender } = idea;
  const name = sender.name ?? sender.email;
  return {
    headline: copy.pickCustomer,
    detail: customerCandidates.length > 0 ? copy.pickCustomerHint : copy.noCustomer,
    actions: [
      ...customerCandidates.slice(0, 3).map((candidate) => ({ label: candidate.name, plain: true, onSelect: () => on.choose(candidate) })),
      { label: copy.findCustomer, plain: true, onSelect: on.find },
      ...(name ? [{ label: copy.useName, plain: true, onSelect: () => on.choose({ kind: 'name', id: null, name, email: sender.email }) }] : []),
    ],
  };
}

/** Which product a line means. */
function askLine(line: DraftLine, copy: Copy, on: { setLine: (line: DraftLine) => void; drop: (key: string) => void }): Asked {
  const others = line.candidates.filter((item) => item.productId !== line.item?.productId || item.variantId !== line.item?.variantId);
  const actions: LeadAction[] = [
    ...(line.item ? [{ label: copy.yes, onSelect: () => on.setLine({ ...line, sure: true }) }] : []),
    ...others.slice(0, 3).map((item) => ({ label: item.name, plain: true, onSelect: () => on.setLine(withItem(line, item)) })),
    { label: copy.none, plain: true, onSelect: () => on.drop(line.key) },
  ];
  if (line.item) {
    return {
      headline: fill(copy.isThis, { words: line.quote, name: line.item.name }),
      detail: line.because ? copy.because[line.because] : undefined,
      actions,
    };
  }
  return {
    headline: fill(copy.whichOne, { words: line.quote }),
    detail: others.length > 0 ? undefined : copy.whichQuantity,
    actions,
  };
}

function Question({
  draft,
  pending,
  setDraft,
  onPlace,
  placing,
  onSay,
  said,
  saying,
}: Readonly<{
  draft: Draft;
  pending: Pending;
  setDraft: (draft: Draft) => void;
  onPlace: () => void;
  placing: boolean;
  onSay: (words: string) => void;
  said: string | null;
  saying: boolean;
}>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.fromText;
  const [picking, setPicking] = useState(false);
  const setLine = (next: DraftLine) => setDraft({ ...draft, lines: draft.lines.map((line) => (line.key === next.key ? next : line)) });
  const drop = (key: string) => setDraft({ ...draft, lines: draft.lines.filter((line) => line.key !== key) });
  const choose = (customer: DraftCustomer) => setDraft({ ...draft, customer });

  let asked: Asked;
  switch (pending.kind) {
    case 'customer':
      asked = askCustomer(draft.idea, copy, { choose, find: () => setPicking(true) });
      break;
    case 'line':
      asked = askLine(pending.line, copy, { setLine, drop });
      break;
    case 'ready':
      asked = {
        headline: copy.ready,
        detail: plural(draft.lines.length, copy.readyDetail, getLocale()),
        actions: [{ label: placing ? copy.placing : copy.place, onSelect: onPlace }],
      };
      break;
    default:
      asked = { headline: copy.noLines, actions: [] };
  }

  return (
    <AssistantDock>
      <LeadIsland
        headline={asked.headline}
        detail={said ?? asked.detail}
        actions={asked.actions}
        busy={saying}
        onSay={draft.lines.length > 0 ? onSay : undefined}
        sayPlaceholder={copy.say}
      />
      <RecordSelectionModal
        open={picking}
        onOpenChange={setPicking}
        kind="company"
        onSelectRecord={(record: SelectableRecord) => {
          setPicking(false);
          choose({ kind: record.kind, id: record.id, name: record.displayName, email: record.email ?? null });
        }}
      />
    </AssistantDock>
  );
}

export default function OrderFromTextPage() {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.fromText;
  const router = useRouter();
  const canCreate = useCan('orders:create');
  const read = useOrderIdea();
  const change = useChangeOrderIdea();
  const create = useCreateCommerceOrder();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [placed, setPlaced] = useState(false);

  if (!canCreate || !isCommerceAiAvailable()) {
    return (
      <div className="p-6">
        <EmptyState title={canCreate ? t.weldcommerceAssistant.common.noAi : t.weldcommerceAssistant.common.noAccess} />
      </div>
    );
  }

  const readIt = (source: ReadSource) =>
    read.mutate({ ...source, locale: getLocale() }, { onSuccess: (idea) => setDraft(toDraft(idea)) });

  if (!draft) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-2xl space-y-5 p-4 md:p-6">
          <BackLink />
          <header className="space-y-1">
            <h1 className="text-[29px] font-medium leading-tight tracking-tight">{copy.title}</h1>
            <p className="text-sm text-muted-foreground">{copy.description}</p>
          </header>
          <SourceInput
            label={copy.pasteLabel}
            placeholder={copy.pastePlaceholder}
            submitLabel={copy.read}
            busyLabel={copy.reading}
            busy={read.isPending}
            accept="application/pdf,image/*"
            accepts={(file) => isReadableFile(file.type)}
            error={read.isError ? errorMessage(read.error, copy.readFailed) : null}
            onSubmit={readIt}
          />
        </div>
      </div>
    );
  }

  const pending = nextQuestion(draft);
  const activeKey = pending.kind === 'line' ? pending.line.key : null;

  const sayIt = (words: string) => {
    setSaid(null);
    change.mutate(
      {
        text: words,
        locale: getLocale(),
        lines: draft.lines.flatMap((line) =>
          line.item
            ? [{ productId: line.item.productId, variantId: line.item.variantId, name: line.item.name, quantity: line.quantity, unitPrice: line.unitPrice ?? 0 }]
            : [],
        ),
      },
      {
        onSuccess: (result) => {
          setSaid(result.reply || (result.understood ? copy.changed : t.weldcommerceAssistant.question.notUnderstood));
          if (!result.understood) return;
          const lines: DraftLine[] = result.lines.map((next, index) => {
            const before = draft.lines.find((line) => line.item?.productId === next.item.productId && line.item.variantId === next.item.variantId);
            return {
              key: before?.key ?? `changed-${index}`,
              quote: before?.quote ?? '',
              item: next.item,
              candidates: before?.candidates ?? [],
              sure: true,
              because: before?.because ?? null,
              quantity: next.quantity,
              unitPrice: next.unitPrice,
              free: before?.free ?? null,
            };
          });
          // Lines nobody has decided on yet were not sent along; they stay.
          setDraft({ ...draft, lines: [...lines, ...draft.lines.filter((line) => !line.item)] });
        },
        onError: (error) => setSaid(errorMessage(error, t.weldcommerceAssistant.common.failed)),
      },
    );
  };

  const place = () => {
    if (create.isPending) return;
    const note = draft.idea.wantedBy ? fill(copy.wantedBy, { date: dayMonth(draft.idea.wantedBy.date) }) : null;
    create.mutate(toOrderInput(draft, note), {
      onSuccess: (res) => {
        setPlaced(true);
        toast.success(fill(copy.placed, { number: res.data.orderNumber }));
        // After the guard has seen that nothing is unsaved any more.
        setTimeout(() => router.push(`/weldcommerce/orders?stack=order:${encodeURIComponent(res.data.id)}`), 0);
      },
      onError: (error) => toast.error(errorMessage(error, copy.placeFailed)),
    });
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <UnsavedChangesGuard dirty={!placed} />
      <div className="flex shrink-0 items-center justify-between border-b px-4 py-2">
        <BackLink />
        <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
          {copy.startOver}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-72">
        <div className="grid lg:min-h-full lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <SourceText draft={draft} activeKey={activeKey} />
          <DraftOrder
            draft={draft}
            activeKey={activeKey}
            onLine={(next) => setDraft({ ...draft, lines: draft.lines.map((line) => (line.key === next.key ? next : line)) })}
            onRemove={(key) => setDraft({ ...draft, lines: draft.lines.filter((line) => line.key !== key) })}
          />
        </div>
      </div>
      <Question
        draft={draft}
        pending={pending}
        setDraft={setDraft}
        onPlace={place}
        placing={create.isPending}
        onSay={sayIt}
        said={said}
        saying={change.isPending}
      />
    </div>
  );
}
