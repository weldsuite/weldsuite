import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * Skeletons of the auth screens that are not the sign-in form (that one is
 * `components/login-pending-skeleton.tsx`). Full-page, no module header.
 * Route-tree code: skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/**
 * A short auth form (`/auth/register`, `/auth/forgot-password`,
 * `/auth/reset-password`): the sign-in screen's frame with a heading, `fields`
 * labelled inputs, the submit button and the footer line.
 */
export function AuthFormSkeleton({ fields = 3 }: Readonly<{ fields?: number }>) {
  return (
    <ScreenSkeleton className="relative min-h-screen bg-white">
      <div className="flex flex-1 flex-col justify-center px-8 py-12 lg:px-16">
        <div className="mx-auto w-full max-w-[448px]">
          <div className="mb-8 space-y-2">
            <Skeleton className="h-[26px] w-56" />
            <Skeleton className="h-4 w-72 max-w-full" />
          </div>
          <div className="space-y-[25px]">
            {Array.from({ length: fields }, (_, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-[40px] w-full" />
              </div>
            ))}
            <Skeleton className="h-[42px] w-full rounded-[calc(var(--radius)+1px)]" />
          </div>
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-6 flex justify-center">
        <Skeleton className="h-4 w-52" />
      </div>
    </ScreenSkeleton>
  );
}

/** A message screen (`/auth/error`, `/auth/sso-callback`): the logo, then a centred title, a line and two buttons. */
export function AuthMessageSkeleton() {
  return (
    <ScreenSkeleton className="min-h-screen">
      <div className="flex shrink-0 justify-center py-6">
        <Skeleton className="h-8 w-36" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-10">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-72 max-w-full" />
        <div className="mt-5 flex gap-2">
          <Skeleton className="h-9 w-24" />
          <Skeleton className="h-9 w-32" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The MCP workspace chooser (`/auth/mcp-workspace`): a centred title and subtitle, the workspace options, then the buttons. */
export function AuthWorkspaceChooserSkeleton() {
  return (
    <ScreenSkeleton className="min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="space-y-2">
          <Skeleton className="mx-auto h-6 w-56" />
          <Skeleton className="mx-auto h-4 w-72 max-w-full" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-md" />
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Skeleton className="h-9 w-20" />
          <Skeleton className="h-9 w-28" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}
