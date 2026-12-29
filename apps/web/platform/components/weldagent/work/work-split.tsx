import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useWork } from './work-context';
import { WorkPanel } from './work-panel';

/** A chat page with room for the work its agent shows: the chat on the left, the work on the right. */
export function WorkSplit({ children }: Readonly<{ children: ReactNode }>) {
  const work = useWork();
  const full = !!work?.open && work.mode === 'full';
  return (
    <div className="flex h-full w-full overflow-hidden bg-background">
      <div className={cn('flex min-w-0 flex-1 flex-col overflow-hidden', work?.open && 'md:w-[38%] md:min-w-[340px] md:flex-none', full && 'md:hidden')}>
        {children}
      </div>
      <WorkPanel className={cn('md:flex-1', !full && 'md:border-l')} />
    </div>
  );
}
