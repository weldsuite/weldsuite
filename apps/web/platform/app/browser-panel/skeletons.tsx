import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { PANEL_PAGE_CLASS, PanelFrame } from './panel-frame';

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

/** The company panel while its company is looked up: avatar and name, tabs, details. */
export function CompanyPanelSkeleton() {
  return (
    <PanelFrame
      avatar={<Skeleton className="size-[22px] rounded-[32%]" />}
      title={<Skeleton className="h-4 w-32" />}
      bodyClassName="p-0"
    >
      <div aria-hidden>
        <div className="flex h-10 items-center gap-6 border-b px-4">
          {['w-16', 'w-16', 'w-14'].map((width, i) => (
            <Skeleton key={i} className={`h-3.5 ${width}`} />
          ))}
        </div>
        <div className="space-y-4 p-4">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="flex items-center gap-4">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3.5 w-32" />
            </div>
          ))}
        </div>
      </div>
    </PanelFrame>
  );
}

/** The panel next to a website (`/browser-panel`): its header and a section. */
export function BrowserPanelSkeleton() {
  return (
    <ScreenSkeleton className={PANEL_PAGE_CLASS}>
      <PanelFrame title={<Skeleton className="h-4 w-32" />} loading>
        <PanelRowsSkeleton rows={4} />
      </PanelFrame>
    </ScreenSkeleton>
  );
}
