import type { ComponentProps, ReactNode } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@/lib/utils';

/** The top bar of a side panel (WeldAgent, notifications): its title on the left, icon buttons on the right. */
export function DrawerHeader({ children, actions }: Readonly<{ children: ReactNode; actions: ReactNode }>) {
  return (
    <div className="flex h-[53px] flex-shrink-0 items-center justify-between gap-2 border-b px-3">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
      <div className="flex items-center gap-0.5">{actions}</div>
    </div>
  );
}

/** The look of a side panel's title. */
export const DRAWER_TITLE_CLASS = 'text-sm font-semibold';

/** A 28px icon button in a `DrawerHeader`. */
export function DrawerHeaderButton({ className, ...props }: ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="sm" className={cn('h-7 w-7 p-0', className)} {...props} />;
}
