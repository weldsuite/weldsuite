import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Trash2 } from 'lucide-react';
import type { DisplayItem, LiveObject } from '@weldsuite/docs-engine';
import { LIVE_BLOCK_ICONS } from '@/components/live-blocks/icons';
import { LiveDataBlock } from '@/components/live-blocks/live-data-block';
import { useI18n } from '@/lib/i18n/provider';
import { LIVE_MIN_HEIGHT, type DocController } from './model/doc-controller';
import { deleteObject, patchObject, type SelectedLive } from './model/image-actions';

type LiveItem = Extract<DisplayItem, { kind: 'live' }>;

interface LiveBlocksProps {
  controller: DocController;
  /** What the page draws. */
  items: readonly DisplayItem[];
  /** The live block that is selected on this page, which is the one in use. */
  selected: SelectedLive | null;
  /** Page points per screen pixel. */
  ptPerPx: number;
}

/**
 * The live blocks of one page, over its drawing: each at the place the layout
 * gave it, with what this person may see. A block takes clicks and scrolling
 * only once it is selected, so until then the page scrolls and selects as it
 * does over text.
 */
export function LiveBlocks({ controller, items, selected, ptPerPx }: Readonly<LiveBlocksProps>) {
  const blocks = items.filter((item): item is LiveItem => item.kind === 'live');
  return blocks.map((item, i) => {
    const active = selected?.pos === item.pos && selected.story === item.story;
    // By its id, so typing above a block moves it without loading it again. The number keeps two copies apart.
    const nth = blocks.slice(0, i).filter((other) => other.live.id === item.live.id).length;
    return <LiveBox key={`${item.live.id}:${nth}`} controller={controller} item={item} active={active} ptPerPx={ptPerPx} />;
  });
}

function LiveBox({ controller, item, active, ptPerPx }: Readonly<{ controller: DocController; item: LiveItem; active: boolean; ptPerPx: number }>) {
  const { t } = useI18n();
  const tl = t.welddocs.live;
  const [dragged, setDragged] = useState<number | null>(null);
  const { live, x, y, width } = item;
  const height = dragged ?? item.height;
  const name = t.liveBlocks.types[live.type];
  const editable = !controller.readOnly && controller.liveAvailable;

  // Once a source is picked its choice is gone, and the focus with it: typing goes on in the document.
  useEffect(() => {
    if (active && live.source) controller.returnFocus();
  }, [active, controller, live.source]);

  const setHeight = (next: number) => patchObject(controller, item, { height: Math.round(clamp(next, LIVE_MIN_HEIGHT, controller.maxLiveHeight)) });

  const startResize = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const at = (ev: globalThis.PointerEvent) => clamp(item.height + (ev.clientY - startY) * ptPerPx, LIVE_MIN_HEIGHT, controller.maxLiveHeight);
    const move = (ev: globalThis.PointerEvent) => setDragged(at(ev));
    const up = (ev: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragged(null);
      if (at(ev) !== item.height) setHeight(at(ev));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // On the way down, as choosing a source keeps its keys to itself.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    // Choosing another source: the first Escape only closes the choice.
    if (live.source && e.target instanceof Element && e.target.closest('fieldset')) return;
    e.stopPropagation();
    controller.setSelection({ story: item.story, anchor: item.pos + 1, head: item.pos + 1 });
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    controller.returnFocus();
  };

  const box = { left: `${x}pt`, top: `${y}pt`, width: `${width}pt`, height: `${height}pt` };
  return (
    <>
      <div
        role="group"
        aria-label={name}
        className={`absolute isolate text-foreground ${active ? 'pointer-events-auto cursor-auto select-text' : 'pointer-events-none'}`}
        style={box}
        // What is not in use belongs to the page, whose keys walk the text.
        inert={!active}
        onKeyDownCapture={onKeyDown}
        // Clicks in the block are its own: they neither move the caret nor open the page's menu.
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        onMouseUp={() => {
          // Undo and Delete keep working after a click on nothing in particular, unless text was selected to copy.
          if (window.getSelection()?.isCollapsed !== false) controller.returnFocus();
        }}
      >
        <LiveContent live={live} active={active} editable={editable} available={controller.liveAvailable} onSource={(source) => patchObject(controller, item, { source })} />
      </div>
      {active && <div aria-hidden className="pointer-events-none absolute rounded-lg border-2 border-blue-600" style={box} />}
      {active && editable && (
        <>
          <div
            role="slider"
            aria-label={tl.resize}
            aria-orientation="vertical"
            aria-valuemin={LIVE_MIN_HEIGHT}
            aria-valuemax={Math.round(controller.maxLiveHeight)}
            aria-valuenow={Math.round(height)}
            tabIndex={0}
            className="absolute h-2 w-8 cursor-ns-resize rounded-full border border-white bg-blue-600"
            style={{ left: `calc(${x + width / 2}pt - 16px)`, top: `calc(${y + height}pt - 4px)` }}
            onPointerDown={startResize}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              const step = { ArrowUp: -RESIZE_STEP, ArrowDown: RESIZE_STEP }[e.key];
              if (!step) return;
              e.preventDefault();
              e.stopPropagation();
              setHeight(item.height + step);
            }}
          />
          <button
            type="button"
            aria-label={tl.delete}
            title={tl.delete}
            className="absolute flex size-7 items-center justify-center rounded-md border bg-popover text-popover-foreground shadow-md hover:bg-accent"
            style={{ left: `calc(${x + width}pt - 28px)`, top: `calc(${y + height}pt + 6px)` }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => {
              deleteObject(controller, item);
              controller.returnFocus();
            }}
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        </>
      )}
    </>
  );
}

const RESIZE_STEP = 12;

interface LiveContentProps {
  live: LiveObject;
  active: boolean;
  editable: boolean;
  available: boolean;
  onSource: (source: string) => void;
}

/** The data; its name alone until a source is picked, and where nothing can be read (the signed-out preview). */
function LiveContent({ live, active, editable, available, onSource }: Readonly<LiveContentProps>) {
  const { t } = useI18n();
  const choosing = active && editable;
  if (available && (live.source || choosing)) {
    return <LiveDataBlock type={live.type} source={live.source} onSourceChange={choosing ? onSource : undefined} fill hideActions={!active} />;
  }
  const Icon = LIVE_BLOCK_ICONS[live.type];
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/30 text-sm text-muted-foreground">
      <Icon className="size-5" aria-hidden />
      {t.liveBlocks.types[live.type]}
    </div>
  );
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
