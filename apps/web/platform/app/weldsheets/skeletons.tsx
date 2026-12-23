import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { OfficeHomeSkeleton } from '@/app/welddocs/skeletons';

/*
 * WeldSheets' screen skeletons. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** WeldSheets home (`/weldsheets`): the strip to start a spreadsheet, then the spreadsheet list. */
export function WeldSheetsHomeSkeleton() {
  return <OfficeHomeSkeleton />;
}

const COLUMNS = 8;
const ROWS = 24;

/** A spreadsheet (`/weldsheets/$sheetId`): the header row, toolbar, formula bar, the grid with its headings and the tab bar. */
export function WeldSheetSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-3 border-b border-border px-3 md:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="size-[30px] shrink-0 rounded-md" />
          <Skeleton className="h-5 w-48 max-w-[40vw]" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="hidden size-8 sm:block" />
          <Skeleton className="h-8 w-20" />
        </div>
      </div>
      <div className="flex h-12 shrink-0 items-center gap-2 overflow-hidden border-b bg-muted/30 px-3">
        {Array.from({ length: 16 }, (_, i) => (
          <Skeleton key={i} className={i === 3 || i === 4 ? 'h-5 w-16 shrink-0' : 'h-5 w-6 shrink-0'} />
        ))}
      </div>
      <div className="flex h-8 shrink-0 items-center gap-2 border-b px-3">
        <Skeleton className="h-5 w-16" />
        <Skeleton className="h-5 flex-1" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className="flex h-6 border-b bg-muted/30">
          <div className="w-10 shrink-0 border-r" />
          {Array.from({ length: COLUMNS }, (_, i) => (
            <div key={i} className="flex w-24 shrink-0 items-center justify-center border-r">
              <Skeleton className="h-3 w-3" />
            </div>
          ))}
        </div>
        {Array.from({ length: ROWS }, (_, row) => (
          <div key={row} className="flex h-6 border-b">
            <div className="flex w-10 shrink-0 items-center justify-center border-r bg-muted/30">
              <Skeleton className="h-3 w-3" />
            </div>
            {Array.from({ length: COLUMNS }, (_, col) => (
              <div key={col} className="flex w-24 shrink-0 items-center border-r px-1.5">
                {row < 5 && col < 4 && <Skeleton className="h-3 w-full" />}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="flex h-9 shrink-0 items-center gap-2 border-t bg-muted/30 px-3">
        <Skeleton className="size-6" />
        <Skeleton className="h-5 w-20" />
      </div>
    </ScreenSkeleton>
  );
}
