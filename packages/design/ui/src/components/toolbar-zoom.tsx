import * as React from 'react';
import { Minus, Plus } from 'lucide-react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { formatShortcut, isMacPlatform } from '@weldsuite/ui/lib/shortcut';
import { cn } from '@weldsuite/ui/lib/utils';

export interface ToolbarZoomLabels {
  /** Names the group for screen readers ("Zoom"). */
  group: string;
  zoomOut: string;
  zoomIn: string;
  /** What the middle button does ("Zoom to 100%", "Fit to window"). */
  reset: string;
}

/** Shortcuts written with platform-neutral tokens (`mod`, `shift`, `alt` and the key), shown in the tooltips. */
export interface ToolbarZoomShortcuts {
  zoomOut?: readonly string[];
  zoomIn?: readonly string[];
  reset?: readonly string[];
}

export interface ToolbarZoomProps {
  /** The zoom as a fraction: 1 is 100%. */
  zoom: number;
  /** Shown instead of the percentage ("Fit" while the view fits the window). */
  valueText?: string;
  onZoomOut: () => void;
  onZoomIn: () => void;
  /** The middle button: back to 100%, or to the editor's own default. */
  onReset: () => void;
  canZoomOut?: boolean;
  canZoomIn?: boolean;
  labels: ToolbarZoomLabels;
  shortcuts?: ToolbarZoomShortcuts;
  /** Where the tooltips open; below in an editor's top row (the default), clear of the header. */
  tooltipSide?: 'top' | 'bottom';
  className?: string;
}

const STEP_BUTTON =
  'inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-md px-1.5 text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4';
const VALUE_BUTTON = 'inline-flex h-8 min-w-12 shrink-0 items-center justify-center rounded-md px-1 text-xs tabular-nums text-foreground hover:bg-accent';

/** `aria-keyshortcuts` for a shortcut ("Control+-", "Meta+-"). */
function ariaShortcut(keys: readonly string[] | undefined): string | undefined {
  if (!keys?.length) return undefined;
  const names: Record<string, string> = { mod: isMacPlatform() ? 'Meta' : 'Control', shift: 'Shift', alt: 'Alt' };
  return keys.map((k) => names[k] ?? k).join('+');
}

function ZoomButton({
  label,
  keys,
  side,
  className,
  disabled,
  onClick,
  children,
}: Readonly<{ label: string; keys?: readonly string[]; side: 'top' | 'bottom'; className: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={className}
          aria-label={label}
          aria-keyshortcuts={ariaShortcut(keys)}
          disabled={disabled}
          onClick={onClick}
          // Keeps focus (and the caret or selection) in the editor.
          onMouseDown={(e) => e.preventDefault()}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side={side}>
        <span className="flex items-center gap-2">
          {label}
          {keys?.length ? <span className="font-medium tabular-nums opacity-60">{formatShortcut(keys)}</span> : null}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The editors' zoom: − , the level, +, at the right end of the tools row. The
 * level is a button too: back to 100% (or the editor's default).
 */
export function ToolbarZoom({
  zoom,
  valueText,
  onZoomOut,
  onZoomIn,
  onReset,
  canZoomOut = true,
  canZoomIn = true,
  labels,
  shortcuts,
  tooltipSide = 'bottom',
  className,
}: ToolbarZoomProps) {
  return (
    <div role="group" aria-label={labels.group} data-slot="toolbar-zoom" className={cn('ml-auto flex shrink-0 items-center gap-0.5 pl-2', className)}>
      <ZoomButton label={labels.zoomOut} keys={shortcuts?.zoomOut} side={tooltipSide} className={STEP_BUTTON} disabled={!canZoomOut} onClick={onZoomOut}>
        <Minus aria-hidden="true" />
      </ZoomButton>
      <ZoomButton label={labels.reset} keys={shortcuts?.reset} side={tooltipSide} className={VALUE_BUTTON} onClick={onReset}>
        {valueText ?? `${Math.round(zoom * 100)}%`}
      </ZoomButton>
      <ZoomButton label={labels.zoomIn} keys={shortcuts?.zoomIn} side={tooltipSide} className={STEP_BUTTON} disabled={!canZoomIn} onClick={onZoomIn}>
        <Plus aria-hidden="true" />
      </ZoomButton>
    </div>
  );
}

/**
 * The next level in `levels` (sorted, ascending) from `zoom`, one step in
 * `dir`; `zoom` itself when there is none that way.
 */
export function stepZoom(levels: readonly number[], zoom: number, dir: 1 | -1): number {
  const eps = 0.001;
  if (dir > 0) return levels.find((z) => z > zoom + eps) ?? zoom;
  return [...levels].reverse().find((z) => z < zoom - eps) ?? zoom;
}
