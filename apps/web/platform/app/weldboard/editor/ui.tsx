import { createContext, useContext, useState, type DragEvent, type ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { formatShortcut, isMacPlatform } from '@weldsuite/ui/lib/shortcut';
import { cn } from '@/lib/utils';
import { TOOL_DRAG_TYPE, type ToolKind } from './model/tools';

// Toolbar building blocks for the board editor. Buttons keep focus on the
// board (mousedown is prevented), so a click acts on the selection. A tool
// that drags onto the board lets mousedown through (a drag needs it); picking
// a tool changes the board, which takes focus back.

/** Props that let a toolbar button be dragged onto the board as `tool`. */
function toolDrag(tool: ToolKind | undefined) {
  if (!tool) return { onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault() };
  return {
    draggable: true,
    onDragStart: (e: DragEvent<HTMLButtonElement>) => {
      e.dataTransfer.setData(TOOL_DRAG_TYPE, tool);
      e.dataTransfer.effectAllowed = 'copy';
    },
  };
}

/**
 * One panel in the board's right-hand side panel (frames, facilitation,
 * comments, versions): its header and a body that scrolls. Two open at once
 * share the height.
 */
export const SIDE_PANEL = 'flex min-h-0 flex-1 flex-col bg-background';
/** A side panel's heading row: as tall as the board's tool row (48px), so the two line up side by side. */
export const SIDE_PANEL_HEADER = 'flex h-12 shrink-0 items-center justify-between border-b px-3';

export const TOOL_BUTTON =
  'inline-flex size-8 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-[18px]';
export const BAR_BUTTON =
  'inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-sm text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4';

/** The side a tooltip or panel opens on. */
type TooltipSide = 'top' | 'right' | 'bottom' | 'left';

/** Where the tooltips of the buttons inside open when they don't say (above, else): below in the board's top row. */
export const TooltipSideContext = createContext<TooltipSide | undefined>(undefined);

/**
 * A shortcut, written once with platform-neutral tokens (`mod`, `shift`, `alt`
 * and the key): "⌘⇧Z" on a Mac, "Ctrl+Shift+Z" elsewhere.
 */
export type Shortcut = readonly string[];

/** `aria-keyshortcuts` for a shortcut ("Control+Shift+Z", "Meta+Shift+Z"). */
function ariaShortcut(keys: Shortcut | undefined): string | undefined {
  if (!keys?.length) return undefined;
  const names: Record<string, string> = { mod: isMacPlatform() ? 'Meta' : 'Control', shift: 'Shift', alt: 'Alt' };
  return keys.map((k) => names[k] ?? k).join('+');
}

/** The label and, after it, the shortcut in a quieter tone. */
export function TooltipLabel({ label, keys }: { label: string; keys?: Shortcut }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      {keys?.length ? <span className="font-medium tabular-nums opacity-60">{formatShortcut(keys)}</span> : null}
    </span>
  );
}

export function WithTooltip({ label, keys, side, children }: { label: string; keys?: Shortcut; side?: TooltipSide; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>
        <TooltipLabel label={label} keys={keys} />
      </TooltipContent>
    </Tooltip>
  );
}

export function BarButton({
  label,
  keys,
  onClick,
  active,
  disabled,
  className,
  side,
  children,
  onDoubleClick,
  dragTool,
}: {
  label: string;
  /** Its keyboard shortcut, shown in the tooltip. */
  keys?: Shortcut;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
  side?: TooltipSide;
  children: ReactNode;
  onDoubleClick?: () => void;
  /** Can be dragged onto the board to place this tool there. */
  dragTool?: ToolKind;
}) {
  const sideHere = useContext(TooltipSideContext);
  return (
    <WithTooltip label={label} keys={keys} side={side ?? sideHere}>
      <button
        type="button"
        className={cn(className ?? BAR_BUTTON, active && 'bg-primary/10 text-primary hover:bg-primary/15')}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={active}
        aria-keyshortcuts={ariaShortcut(keys)}
        {...toolDrag(dragTool)}
      >
        {children}
      </button>
    </WithTooltip>
  );
}

export function Divider({ vertical = true }: { vertical?: boolean }) {
  return vertical ? <div className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden /> : <div className="my-1 h-px w-6 shrink-0 bg-border" aria-hidden />;
}

/**
 * A toolbar button that opens a small panel. `children` may be a function of
 * `close`, for a panel that closes once something is picked in it.
 */
export function BarPopover({
  label,
  keys,
  trigger,
  children,
  side = 'bottom',
  tooltipSide,
  active,
  className,
  open,
  onOpenChange,
  dragTool,
}: {
  label: string;
  keys?: Shortcut;
  trigger: ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  side?: TooltipSide;
  /** Where its tooltip opens: above by default (or as `TooltipSideContext` says), below in the board's top toolbar (clear of the header). */
  tooltipSide?: TooltipSide;
  active?: boolean;
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Can be dragged onto the board to place this tool there. */
  dragTool?: ToolKind;
}) {
  const sideHere = useContext(TooltipSideContext);
  const tipSide = tooltipSide ?? (side === 'right' ? 'right' : (sideHere ?? 'top'));
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <WithTooltip label={label} keys={keys} side={tipSide}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={label}
            aria-pressed={active}
            aria-keyshortcuts={ariaShortcut(keys)}
            // Stays highlighted while its menu is open (`data-state` is the tooltip's here, so `aria-expanded`).
            className={cn(className ?? BAR_BUTTON, 'aria-expanded:bg-accent', active && 'bg-primary/10 text-primary aria-expanded:bg-primary/15')}
            {...toolDrag(dragTool)}
          >
            {trigger}
          </button>
        </PopoverTrigger>
      </WithTooltip>
      <PopoverContent
        side={side}
        align="start"
        className="w-auto p-2"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // Escape closes this panel only: the board would otherwise also take it (and drop the tool picked here).
        onEscapeKeyDown={(e) => e.stopPropagation()}
      >
        {typeof children === 'function' ? children(() => setOpen(false)) : children}
      </PopoverContent>
    </Popover>
  );
}
