import { ScreenSkeleton, TabsSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * An entity's invoice templates, under Settings: each skeleton is its route's
 * `pendingComponent` and what the page shows until its first data arrives.
 * Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

const CARD_SLOTS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;

/** The template list (`/settings/entities/$id/invoice-templates`): the list toolbar, then template cards with a page preview. */
export function InvoiceTemplatesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(0,300px))] gap-4 p-4">
        {CARD_SLOTS.map((slot) => (
          <div key={slot} className="overflow-hidden rounded-xl border bg-card">
            <div className="bg-muted/40 px-6 pt-6">
              <Skeleton className="aspect-[210/180] w-full rounded-b-none" />
            </div>
            <div className="space-y-2 border-t p-3">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-3 w-20" />
            </div>
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** The template designer (`/settings/entities/$id/invoice-templates/$templateId`): a 53px top bar, the page on the canvas, the 399px inspector. */
export function InvoiceTemplateDesignerSkeleton() {
  return (
    <ScreenSkeleton className="bg-background">
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-3 border-b px-3">
        <div className="flex items-center gap-2">
          <Skeleton className="size-7" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="hidden items-center gap-3 md:flex">
          <Skeleton className="h-8 w-[5.5rem]" />
          <Skeleton className="h-8 w-28" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-16" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 justify-center overflow-hidden bg-muted/40 p-8">
          <Skeleton className="aspect-[210/297] h-full max-h-[880px] max-w-full rounded-sm" />
        </div>
        <div className="hidden w-[399px] shrink-0 flex-col border-l lg:flex">
          <div className="flex h-[50px] shrink-0 flex-col justify-end px-4">
            <TabsSkeleton count={3} />
          </div>
          <div className="space-y-5 p-4">
            {CARD_SLOTS.slice(0, 4).map((slot) => (
              <div key={slot} className="space-y-2">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}
