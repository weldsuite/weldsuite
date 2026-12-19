import {
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldPass's screen skeletons: each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** Passwords (`/weldpass`), a vault's items, vaults, projects and the health report: the list's top bar, then its rows. */
export function PassListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} />
      <TableSkeleton columns={3} />
    </ScreenSkeleton>
  );
}

/** `TabsPage`: the toolbar row with its back button, then the underline tabs. */
function PassTabsHeaderSkeleton({ tabs = 3 }: Readonly<{ tabs?: number }>) {
  return (
    <>
      <ToolbarSkeleton
        filters={1}
        actions={1}
        leading={<Skeleton className="size-8 shrink-0" />}
      />
      <div className="shrink-0 px-4 pt-[10px]">
        <TabsSkeleton count={tabs} className="-mx-4 px-4" />
      </div>
    </>
  );
}

/** A project's secrets (`/weldpass/projects/$projectId`): the toolbar, the environment tabs, then the secret rows. */
export function PassProjectSecretsSkeleton() {
  return (
    <ScreenSkeleton>
      <PassTabsHeaderSkeleton />
      <TableSkeleton columns={2} avatar={false} rowActions />
    </ScreenSkeleton>
  );
}

/** A project's audit log (`/weldpass/projects/$projectId/audit`): the toolbar, the tabs, then the event rows. */
export function PassProjectAuditSkeleton() {
  return (
    <ScreenSkeleton>
      <PassTabsHeaderSkeleton />
      <TableSkeleton columns={3} />
    </ScreenSkeleton>
  );
}

/** A project's sync targets (`/weldpass/projects/$projectId/sync`): the toolbar, the tabs, then a `max-w-4xl` card of targets. */
export function PassProjectSyncSkeleton() {
  return (
    <ScreenSkeleton>
      <PassTabsHeaderSkeleton />
      <div className="mx-auto w-full max-w-4xl space-y-6 p-6">
        <SectionCardSkeleton description action lines={4} />
        <SectionCardSkeleton description lines={3} />
      </div>
    </ScreenSkeleton>
  );
}
