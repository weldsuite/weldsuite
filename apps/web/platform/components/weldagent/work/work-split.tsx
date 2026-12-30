import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useWork } from './work-context';
import { WorkPanel } from './work-panel';

/**
 * A chat page with room for the work its agent shows: the chat on the left, the
 * work on the right. `beside`: another panel is open next to it already (a
 * thread), so the work takes the chat's place.
 */
export function WorkSplit({ beside = false, className, children }: Readonly<{ beside?: boolean; className?: string; children: ReactNode }>) {
  const work = useWork();
  const full = !!work?.open && (beside || work.mode === 'full');
  return (
    <div className={cn('flex h-full w-full overflow-hidden bg-background', className)}>
      <div className={cn('flex min-w-0 flex-1 flex-col overflow-hidden', work?.open && 'md:w-[38%] md:min-w-[340px] md:flex-none', full && 'md:hidden')}>
        {children}
      </div>
      <WorkPanel className={cn('md:flex-1', !full && 'md:border-l')} />
    </div>
  );
}
