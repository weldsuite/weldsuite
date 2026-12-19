import {
  CardGridSkeleton,
  NavListSkeleton,
  ScreenSkeleton,
  TableSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * Settings → Integrations skeletons. The integrations pages are full width
 * (the layout gives them `h-full` and no column). Route-tree code: skeleton
 * imports only.
 */

/** Integrations (`/settings/integrations`): the category column, then cards grouped by category. */
export function IntegrationsListSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto w-full max-w-[1150px] flex-row">
      <div className="hidden w-60 shrink-0 border-r border-border py-6 pl-8 md:flex md:flex-col">
        <NavListSkeleton items={7} className="p-0 pr-3" />
      </div>
      <div className="min-w-0 flex-1 space-y-8 p-4 md:p-6 md:pl-8">
        {Array.from({ length: 2 }, (_, i) => (
          <div key={`category-${i}`} className="space-y-4">
            <Skeleton className="h-3 w-24" />
            <CardGridSkeleton count={4} lines={1} className="sm:grid-cols-1 md:grid-cols-2 lg:grid-cols-2" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/**
 * One integration (`/settings/integrations/$id`, the provider pages): back
 * link, icon with title and the connect button, then details beside a side column.
 */
export function IntegrationDetailSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-4xl px-6 pb-[72px] pt-8">
      <Skeleton className="mb-8 h-9 w-32" />
      <div className="mb-8 flex items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <Skeleton className="size-14 shrink-0 rounded-xl" />
          <div className="space-y-1.5">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-5 w-72 max-w-full" />
          </div>
        </div>
        <Skeleton className="h-9 w-24 shrink-0" />
      </div>
      <div className="mb-8 h-px bg-border/70" />
      <div className="flex gap-16">
        <div className="hidden w-48 shrink-0 space-y-6 md:block">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
        <div className="min-w-0 flex-1 space-y-4">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
          <div className="overflow-hidden rounded-lg border">
            <TableSkeleton columns={2} rows={4} avatar={false} />
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}
