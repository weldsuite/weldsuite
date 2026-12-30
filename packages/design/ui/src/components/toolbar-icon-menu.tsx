import * as React from 'react';
import { ChevronDown } from 'lucide-react';

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { cn } from '@weldsuite/ui/lib/utils';

/** Space kept between the row and the window's edge. */
const EDGE_GAP = 8;

export interface ToolbarIconMenuItem {
  key: string;
  /** Names the icon, in its tooltip and for screen readers. */
  label: string;
  /** Its keyboard shortcut as this keyboard writes it, after the name in the tooltip. */
  shortcut?: string;
  icon: React.ReactNode;
  /** What the selection has now. */
  checked: boolean;
  onSelect: () => void;
}

export interface ToolbarIconMenuProps {
  label: string;
  /** The button's icon: that of the current choice. */
  trigger: React.ReactNode;
  items: readonly ToolbarIconMenuItem[];
  disabled?: boolean;
  /** Where focus goes when the row closes; without it, back to the button. */
  onCloseAutoFocus?: (event: Event) => void;
  /** Where the tooltips open; below in an editor's top row, clear of the header. */
  tooltipSide?: 'top' | 'bottom';
  /** On the button. */
  className?: string;
}

function Named({ label, shortcut, side, children }: Readonly<{ label: string; shortcut?: string; side?: 'top' | 'bottom'; children: React.ReactNode }>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>
        {label}
        {shortcut && <kbd className="ml-2 font-sans opacity-70">{shortcut}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * An editor's drop-down with a few choices as one row of icons, each named by
 * its tooltip: how text is aligned, say. Left and Right walk the row.
 */
export function ToolbarIconMenu({ label, trigger, items, disabled, onCloseAutoFocus, tooltipSide, className }: Readonly<ToolbarIconMenuProps>) {
  return (
    <DropdownMenu modal={false}>
      <Named label={label} side={tooltipSide}>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button
            type="button"
            data-slot="toolbar-icon-menu"
            aria-label={label}
            className={cn(
              'inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-0.5 rounded-md px-1 text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4',
              className,
            )}
            // Keeps focus (and the caret or selection) in the editor.
            onMouseDown={(e) => e.preventDefault()}
          >
            {trigger}
            <ChevronDown aria-hidden="true" className="!size-3 opacity-60" />
          </button>
        </DropdownMenuTrigger>
      </Named>
      <DropdownMenuContent
        align="start"
        collisionPadding={EDGE_GAP}
        aria-orientation="horizontal"
        className="flex min-w-0 gap-0.5"
        onCloseAutoFocus={onCloseAutoFocus}
        onKeyDown={(e) => {
          // The menu itself only walks up and down.
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const icons = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
          const step = e.key === 'ArrowRight' ? 1 : -1;
          const at = icons.indexOf(document.activeElement as HTMLElement);
          const next = at < 0 && step < 0 ? icons.length - 1 : (at + step + icons.length) % icons.length;
          icons[next]?.focus();
        }}
      >
        {items.map((item) => (
          <Named key={item.key} label={item.label} shortcut={item.shortcut} side={tooltipSide}>
            <DropdownMenuItem
              role="menuitemradio"
              aria-checked={item.checked}
              aria-label={item.label}
              className="size-7 justify-center p-0 [&_svg]:!text-current aria-checked:bg-primary/10 aria-checked:text-primary aria-checked:focus:bg-primary/15 aria-checked:focus:text-primary"
              onSelect={item.onSelect}
            >
              {item.icon}
            </DropdownMenuItem>
          </Named>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
