import { ScreenSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldDocs' list screen skeleton, shared by the other office editors (Sheets,
 * Slides) whose home is the same `NewFileStrip` + `OfficeFileList` layout.
 * A document's own skeleton is `doc/doc-skeleton.tsx`. Route-tree code:
 * skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/**
 * The home of an office editor: the "start a file" strip (blank, import, and
 * any templates as 4:3 or 16:9 tiles), then the file list.
 */
export function OfficeHomeSkeleton({ tiles = 2, wide = false }: Readonly<{ tiles?: number; wide?: boolean }>) {
  return (
    <ScreenSkeleton>
      <div className="shrink-0 border-b bg-muted/40">
        <div className="flex w-full flex-col gap-3 px-4 py-6">
          <Skeleton className="h-4 w-28" />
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
      <ToolbarSkeleton filters={0} actions={0} />
      <TableSkeleton columns={2} avatar={false} rowActions rows={6} />
    </ScreenSkeleton>
  );
}

/** WeldDocs home (`/welddocs`): the strip to start a document, then the document list. */
export function WeldDocsHomeSkeleton() {
  return <OfficeHomeSkeleton />;
}
