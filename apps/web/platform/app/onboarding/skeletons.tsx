import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * Skeleton of the signup wizard (full-page, outside the module shell). Route-tree
 * code: skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The wizard's frame (`OnboardingFrame`): the logo on top, the content centred, the legal links below. */
export function OnboardingFrameSkeleton({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <ScreenSkeleton className="min-h-screen">
      <div className="flex shrink-0 justify-center py-6">
        <Skeleton className="h-8 w-36" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-6 md:py-10">{children}</div>
      <div className="flex shrink-0 items-center justify-center gap-4 py-6">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-28" />
      </div>
    </ScreenSkeleton>
  );
}

/** The signup wizard (`/onboarding`): the question with its fields on the left, a muted preview pane on the right (desktop). */
export function OnboardingSkeleton() {
  return (
    <OnboardingFrameSkeleton>
      <div className="flex w-full max-w-6xl flex-col-reverse gap-10 sm:rounded-2xl sm:border md:min-h-[40dvh] md:flex-row md:gap-0 lg:rounded-3xl">
        <div className="flex w-full justify-center px-6 py-8 sm:px-10 md:w-1/2 md:py-12 lg:px-16">
          <div className="flex w-full max-w-md flex-col gap-6 md:min-h-[520px]">
            <div className="space-y-3">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-8 w-3/4" />
            </div>
            <div className="space-y-5">
              <div className="space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-10 w-full" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-10 w-full" />
              </div>
            </div>
            <Skeleton className="mt-auto h-10 w-full" />
          </div>
        </div>
        <div className="hidden w-1/2 border-l bg-muted/50 lg:block lg:rounded-r-3xl" />
      </div>
    </OnboardingFrameSkeleton>
  );
}

/** The welcome screen (`/welcome`): the frame with a title, a line and a progress bar while the workspace is set up. */
export function WelcomeSkeleton() {
  return (
    <OnboardingFrameSkeleton>
      <div className="flex w-full max-w-sm flex-col items-center gap-3">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-64 max-w-full" />
        <Skeleton className="mt-6 h-2 w-full rounded-full" />
      </div>
    </OnboardingFrameSkeleton>
  );
}
