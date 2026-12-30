/** The ideas for offers, one of them opened beside the list. */
import { useState } from 'react';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ProductThumbnail } from '@/components/objects/product/product-thumbnail';
import { useOfferIdea, useOfferIdeas } from '@/hooks/queries/use-commerce-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';
import { ideaTitle, OfferIdeaView } from './offer-idea-view';

export function OfferIdeas() {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.offers;
  const ideas = useOfferIdeas();
  const [chosen, setChosen] = useState<string | null>(null);
  const rows = ideas.data ?? [];
  const found = rows.findIndex((row) => row.id === chosen);
  const index = found < 0 ? 0 : found;
  const current = rows[index] ?? null;
  const idea = useOfferIdea(current?.id ?? null);

  if (ideas.isError && !ideas.data) {
    return (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void ideas.refetch()} />
      </div>
    );
  }
  if (ideas.isPending) return <CommerceListSkeleton />;
  if (!current) {
    return (
      <div className="p-6">
        <EmptyState title={copy.empty} />
      </div>
    );
  }
  let opened;
  if (idea.data) {
    opened = (
      <OfferIdeaView
        key={idea.data.id}
        idea={idea.data}
        steps={{ index, total: rows.length, onGo: (to) => setChosen(rows[to]?.id ?? null) }}
        onDone={() => setChosen(rows[index + 1]?.id ?? null)}
      />
    );
  } else if (idea.isError) {
    opened = <ErrorState message={copy.loadFailed} onRetry={() => void idea.refetch()} />;
  } else {
    opened = <CommerceListSkeleton />;
  }
  return (
    <div className="relative h-full min-h-0">
      <div className="h-full overflow-y-auto pb-80">
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 md:p-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <ul className="flex gap-2 overflow-x-auto lg:block lg:space-y-1">
            {rows.map((row) => (
              <li key={row.id} className="shrink-0">
                <button
                  type="button"
                  aria-current={row.id === current.id ? 'true' : undefined}
                  onClick={() => setChosen(row.id)}
                  className={cn('flex w-full items-center gap-2.5 rounded-xl border p-2.5 text-left text-sm hover:bg-muted/50', row.id === current.id && 'border-agent-ink bg-agent-soft')}
                >
                  <ProductThumbnail url={row.item.imageUrl} />
                  <span className="max-w-48 truncate lg:max-w-none lg:whitespace-normal">{ideaTitle(row, copy.ideaTitle)}</span>
                </button>
              </li>
            ))}
          </ul>
          {opened}
        </div>
      </div>
    </div>
  );
}
