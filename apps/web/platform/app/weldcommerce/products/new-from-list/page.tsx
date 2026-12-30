/**
 * New products from a list: paste or drop a price list, then go through the
 * drafts one by one. Publishing always waits for a press.
 */
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import type { NewProduct, NewProductBatch } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { AssistantDock } from '@/components/app-assistant/dock';
import { ProductThumbnail } from '@/components/objects/product/product-thumbnail';
import { LeadIsland, type LeadAction } from '@/components/weldagent/work/lead-island';
import {
  isCommerceAiAvailable,
  useAnswerNewProduct,
  useCreateNewProducts,
  useNewProductBatch,
  useNewProductBatches,
  useRewriteProduct,
} from '@/hooks/queries/use-commerce-assistant-queries';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useParams, useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { CommerceNewOrderSkeleton } from '@/app/weldcommerce/skeletons';
import { dayMonth } from '../../lib/assistant-format';
import { SourceInput, type ReadSource } from '../../lib/file-source';
import { errorMessage, fill } from '../../lib/text';
import { ProductEditor } from './product-editor';

const LIST_TYPES = 'application/pdf,image/*,.csv,text/csv,text/plain';

function accepts(file: File) {
  return file.type === 'application/pdf' || file.type.startsWith('image/') || file.type === 'text/csv' || file.type === 'text/plain' || file.name.endsWith('.csv');
}

function BackLink() {
  const { t } = useI18n();
  return (
    <Link href="/weldcommerce/products" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4" aria-hidden="true" />
      {t.weldcommerceAssistant.common.back}
    </Link>
  );
}

function Start() {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.newProducts;
  const router = useRouter();
  const canCreate = useCan('products:create');
  const create = useCreateNewProducts();
  const batches = useNewProductBatches();
  const [supplier, setSupplier] = useState('');
  const ai = isCommerceAiAvailable();

  const fillIn = (source: ReadSource) =>
    create.mutate(
      { ...source, locale: getLocale(), ...(supplier.trim() ? { supplierName: supplier.trim() } : {}) },
      { onSuccess: (batch) => router.push(`/weldcommerce/products/new-from-list/${batch.id}`) },
    );

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-2xl space-y-6 p-4 md:p-6">
        <BackLink />
        <header className="space-y-1">
          <h1 className="text-[29px] font-medium leading-tight tracking-tight">{copy.title}</h1>
          <p className="text-sm text-muted-foreground">{copy.description}</p>
        </header>
        {!canCreate || !ai ? (
          <EmptyState title={canCreate ? t.weldcommerceAssistant.common.noAi : t.weldcommerceAssistant.common.noAccess} />
        ) : (
          <SourceInput
            label={copy.pasteLabel}
            placeholder={copy.pastePlaceholder}
            submitLabel={copy.fill}
            busyLabel={copy.filling}
            busy={create.isPending}
            accept={LIST_TYPES}
            accepts={accepts}
            error={create.isError ? errorMessage(create.error, copy.failed) : null}
            onSubmit={fillIn}
          >
            <div className="space-y-1.5">
              <Label htmlFor="commerce-supplier">{copy.supplier}</Label>
              <Input id="commerce-supplier" value={supplier} onChange={(event) => setSupplier(event.target.value)} autoComplete="organization" />
            </div>
          </SourceInput>
        )}
        {batches.data && batches.data.length > 0 ? (
          <section className="space-y-2">
            <h2 className="text-sm font-medium">{copy.earlier}</h2>
            <ul className="divide-y rounded-2xl border bg-card">
              {batches.data.map((batch) => (
                <li key={batch.id}>
                  <Link href={`/weldcommerce/products/new-from-list/${batch.id}`} className="flex justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/40">
                    <span className="min-w-0 truncate">{fill(plural(batch.count, copy.earlierRow, getLocale()), { source: batch.source })}</span>
                    <span className="shrink-0 text-muted-foreground">{dayMonth(batch.at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function Review({ batch, refetch }: Readonly<{ batch: NewProductBatch; refetch: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.newProducts;
  const locale = getLocale();
  const canUpdate = useCan('products:update');
  const answer = useAnswerNewProduct();
  const rewrite = useRewriteProduct();
  const [chosen, setChosen] = useState<string | null>(null);
  const [gone, setGone] = useState<readonly string[]>([]);
  const [confirm, setConfirm] = useState<'all' | 'drop' | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  // A rewrite bumps the version, so the fields take the new words.
  const [version, setVersion] = useState(0);

  const products = batch.products.filter((product) => !gone.includes(product.id));
  const found = products.findIndex((product) => product.id === chosen);
  const index = found < 0 ? 0 : found;
  const current: NewProduct | undefined = products[index];

  const leave = (id: string) => {
    setChosen(products[index + 1]?.id ?? null);
    setGone((ids) => [...ids, id]);
    setReply(null);
  };
  const answerOne = (how: 'publish' | 'keep' | 'drop') => {
    if (!current || answer.isPending) return;
    answer.mutate(
      { batchId: batch.id, productId: current.id, how },
      { onSuccess: () => leave(current.id), onError: (error) => toast.error(errorMessage(error, copy.saveFailed)) },
    );
  };
  const publishAll = async () => {
    setConfirm(null);
    setAccepting(true);
    try {
      for (const product of products) {
        await answer.mutateAsync({ batchId: batch.id, productId: product.id, how: 'publish' });
        setGone((ids) => [...ids, product.id]);
      }
    } catch (error) {
      toast.error(errorMessage(error, copy.saveFailed));
    } finally {
      setAccepting(false);
    }
  };
  const say = (words: string) => {
    if (!current) return;
    setReply(null);
    rewrite.mutate(
      { batchId: batch.id, productId: current.id, text: words, locale },
      {
        onSuccess: (result) => {
          setReply(result.reply);
          refetch();
          setVersion((n) => n + 1);
        },
        onError: (error) => setReply(errorMessage(error, t.weldcommerceAssistant.common.failed)),
      },
    );
  };

  const leftOut = [
    ...(batch.known.length > 0 ? [plural(batch.known.length, copy.known, locale)] : []),
    ...(batch.repeated > 0 ? [plural(batch.repeated, copy.repeated, locale)] : []),
  ];

  if (!current) {
    return (
      <EmptyState
        title={copy.allDone}
        description={leftOut.length > 0 ? leftOut.join(' ') : undefined}
        action={
          <Button asChild size="sm">
            <Link href="/weldcommerce/products">{copy.toProducts}</Link>
          </Button>
        }
      />
    );
  }

  const actions: LeadAction[] = canUpdate
    ? [
        { label: copy.publish, onSelect: () => answerOne('publish') },
        { label: copy.keep, onSelect: () => answerOne('keep') },
        ...(products.length > 1 ? [{ label: plural(products.length, copy.acceptAll, locale), onSelect: () => setConfirm('all') }] : []),
        { label: copy.drop, onSelect: () => setConfirm('drop') },
      ]
    : [];

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="grid min-h-0 flex-1 overflow-y-auto pb-80 md:grid-cols-[16rem_minmax(0,1fr)] md:overflow-hidden md:pb-0">
        <aside aria-label={copy.list} className="border-b p-3 md:overflow-y-auto md:border-b-0 md:border-r md:pb-80">
          <BackLink />
          <p className="mt-3 text-sm font-medium">{fill(copy.from, { source: batch.source })}</p>
          <p className="text-[13px] text-muted-foreground">{fill(copy.received, { date: dayMonth(batch.at) })}</p>
          {leftOut.map((line) => (
            <p key={line} className="mt-1 text-[13px] text-muted-foreground">
              {line}
            </p>
          ))}
          <ul className="mt-3 flex gap-1 overflow-x-auto md:block md:space-y-1">
            {products.map((product) => (
              <li key={product.id} className="shrink-0 md:shrink">
                <button
                  type="button"
                  aria-current={product.id === current.id ? 'true' : undefined}
                  onClick={() => {
                    setChosen(product.id);
                    setReply(null);
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted/60',
                    product.id === current.id && 'bg-agent-soft',
                  )}
                >
                  <ProductThumbnail url={product.imageUrl} />
                  <span className="max-w-40 truncate md:max-w-none md:whitespace-normal">{product.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <div className="min-w-0 p-4 md:overflow-y-auto md:p-6 md:pb-80">
          <ProductEditor key={`${current.id}-${version}`} product={current} onSaved={refetch} />
        </div>
      </div>
      <AssistantDock>
        <LeadIsland
          headline={fill(copy.question, { name: current.name })}
          detail={reply ?? copy.questionDetail}
          actions={actions}
          steps={{ index, total: products.length, onGo: (to) => setChosen(products[to]?.id ?? null) }}
          busy={answer.isPending || rewrite.isPending || accepting}
          onSay={isCommerceAiAvailable() && canUpdate ? say : undefined}
          sayPlaceholder={copy.say}
        />
      </AssistantDock>
      <ConfirmDialog
        open={confirm === 'all'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={plural(products.length, copy.acceptTitle, locale)}
        description={copy.acceptDescription}
        confirmLabel={plural(products.length, copy.acceptAll, locale)}
        onConfirm={publishAll}
      />
      <ConfirmDialog
        open={confirm === 'drop'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={fill(t.weldcommerceAssistant.products.deleteTitle, { name: current.name })}
        description={t.weldcommerceAssistant.products.deleteDescription}
        confirmLabel={copy.drop}
        variant="destructive"
        onConfirm={() => {
          setConfirm(null);
          answerOne('drop');
        }}
      />
    </div>
  );
}

export default function NewProductsFromListPage() {
  const { t } = useI18n();
  const { batchId } = useParams<{ batchId?: string }>();
  const query = useNewProductBatch(batchId);

  if (!batchId) return <Start />;
  if (query.isError && !query.data) {
    return (
      <div className="p-6">
        <ErrorState message={t.weldcommerceAssistant.common.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!query.data) return <CommerceNewOrderSkeleton />;
  return <Review key={batchId} batch={query.data} refetch={() => void query.refetch()} />;
}
