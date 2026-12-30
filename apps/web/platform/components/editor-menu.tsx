/**
 * The text menus in an editor's header (File, View, Help…), before its other
 * buttons: one component for WeldDocs, WeldSlides and WeldBoard, so they look
 * and behave the same.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { cn } from '@/lib/utils';

/** Space kept between a drop-down and the window's edge. */
export const MENU_EDGE_GAP = 8;

/**
 * Hands typing back to the document after a drop-down command
 * (`DocController.returnFocus`): a menu keeps focus while it fades out, and
 * what is typed meanwhile went to the menu.
 */
export const ReturnFocusContext = createContext<() => void>(() => undefined);

/** `onCloseAutoFocus` of an editor drop-down: no focus back on its trigger, but on the document. */
export function useCloseAutoFocus(): (event: Event) => void {
  const returnFocus = useContext(ReturnFocusContext);
  return (event) => {
    event.preventDefault();
    // Closed by clicking another menu (File, then Edit): that menu has the
    // focus now, and taking it back to the page would close it again.
    if (document.querySelector('[role="menu"][data-state="open"]')) return;
    returnFocus();
  };
}

export function EditorMenu({
  label,
  open,
  onOpenChange,
  className,
  children,
}: Readonly<{
  label: string;
  /** Only for a menu that closes itself (a picker in it). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Of the button. */
  className?: string;
  children: ReactNode;
}>) {
  const onCloseAutoFocus = useCloseAutoFocus();
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn('px-2.5 font-normal data-[state=open]:bg-accent dark:data-[state=open]:bg-accent/50', className)}
          onMouseDown={(e) => e.preventDefault()}
        >
          {label}
        </Button>
      </DropdownMenuTrigger>
      {/* The menus sit on the right of the header: each opens under its own
          button, running leftwards, and keeps clear of the window's edge. */}
      <DropdownMenuContent align="start" collisionPadding={MENU_EDGE_GAP} className="min-w-60" onCloseAutoFocus={onCloseAutoFocus}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
