import { ScreenSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * The list screens' skeletons, shared by the office apps (Docs, Sheets, Board,
 * Slides). Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/**
 * An office app's home: the "start a file" strip (blank, import, and any
 * templates as 4:3 or 16:9 tiles, under its title unless that is hidden), then
 * the file list.
 */
export function OfficeHomeSkeleton({ tiles = 10, wide = false, titled = false }: Readonly<{ tiles?: number; wide?: boolean; titled?: boolean }>) {
  return (
    <ScreenSkeleton>
      <div className="shrink-0 border-b bg-muted/40">
        <div className="flex w-full flex-col gap-3 px-4 py-6">
          {titled && <Skeleton className="h-4 w-28" />}
          <div className="flex gap-4 overflow-hidden pb-1">
            {Array.from({ length: tiles }, (_, i) => (
              <div key={i} className="flex w-44 shrink-0 flex-col gap-1.5">
                <Skeleton className={wide ? 'aspect-video w-full rounded-lg' : 'aspect-[4/3] w-full rounded-lg'} />
                <Skeleton className="h-4 w-20" />
              </div>
            ))}
          </div>
        </div>
      </div>
      <ToolbarSkeleton filters={1} actions={0} />
      <TableSkeleton columns={2} avatar={false} rowActions rows={6} />
    </ScreenSkeleton>
  );
}

/** A folder, and Shared with me: only the list. */
export function OfficeListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={1} actions={0} />
      <TableSkeleton columns={2} avatar={false} rowActions rows={6} />
    </ScreenSkeleton>
  );
}

/** Templates: the toolbar, then the cards (`tall` for pages, else 4:3). */
export function OfficeTemplatesSkeleton({ tall = false, filters = 0 }: Readonly<{ tall?: boolean; filters?: number }>) {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={filters} actions={0} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(14rem,100%),1fr))] gap-x-4 gap-y-6 p-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Skeleton className={tall ? 'h-60 w-full rounded-lg' : 'aspect-[4/3] w-full rounded-lg'} />
            <Skeleton className="h-4 w-24" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}
