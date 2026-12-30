import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/** A few rows of a section while it loads. */
export function PanelRowsSkeleton({ rows = 3 }: Readonly<{ rows?: number }>) {
  return (
    <div className="space-y-3" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-8 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The panel next to a website (`/browser-panel`): its header and a section. */
export function BrowserPanelSkeleton() {
  return (
    <ScreenSkeleton className="border-l bg-background">
      <div className="flex h-12 items-center justify-between border-b px-4">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="size-5 rounded" />
      </div>
      <div className="p-4">
        <PanelRowsSkeleton rows={4} />
      </div>
    </ScreenSkeleton>
  );
}
