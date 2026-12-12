import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  PaintBucket,
  PanelRight,
  PenLine,
  Square,
  Underline,
} from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { ColorButton, IconButton, Menu, Toggle } from '@/app/welddocs/editor/ui';
import type { Box } from './model/geometry';
import type { SlidesController } from './model/slides-controller';

export const FONTS = ['Arial', 'Calibri', 'Cambria', 'Courier New', 'Georgia', 'Garamond', 'Helvetica', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
export const SIZES = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 44, 54, 72, 96];
export const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const LINE_WEIGHTS = [0.5, 1, 2, 3, 4.5, 6, 9];

/** `data-slot` of the selection toolbar, which the slide frame leaves alone. */
export const SELECTION_TOOLBAR = 'selection-toolbar';

/** Space between the toolbar and the selection, and kept from the edges of the slide area, in CSS pixels. */
const GAP = 8;
/** Room for the rotate handle above a selection that shows its handles. */
const ROTATE_ROOM = 38;

/** `#rrggbb` as the engine's colour. */
export function rgbColor(hex: string): { rgb: string } {
  return { rgb: hex.replace('#', '').toUpperCase() };
}

function Separator() {
  return <span role="separator" aria-orientation="vertical" className="mx-1 h-5 w-0 shrink-0 border-l" />;
}

/**
 * The tools for what is selected, floating above it (below it when there is
 * no room above): text, paragraph and shape formatting, and Format options.
 * Rendered inside the slide frame; `box` is the selection's upright bounds in
 * slide points. Only the controls that apply to the selection show.
 */
export function SelectionToolbar({ controller: ctl, box, scale, handles }: { controller: SlidesController; box: Box; scale: number; handles: boolean }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tt = t.weldslides.toolbar;
  const bar = useRef<HTMLDivElement>(null);
  const style = ctl.textStyle();
  const textOn = ctl.textTargets().length > 0;
  const para = ctl.paraProps() as { align?: string };
  const align = para.align ?? 'left';
  const single = ctl.single;
  const shapeOn = ctl.selectedElements().some((e) => e.type === 'shape' || e.type === 'connector');
  const fill = single?.fill?.type === 'solid' ? single.fill.color.rgb : undefined;
  const lineColor = single?.line?.fill?.type === 'solid' ? single.line.fill.color.rgb : undefined;

  usePlacement(bar, box, scale, handles ? ROTATE_ROOM : GAP);
  useRovingFocus(bar);

  return (
    // The slide frame ignores pointers that start here (`SELECTION_TOOLBAR`); its context menu is kept off too.
    <div
      ref={bar}
      role="toolbar"
      aria-label={tt.label}
      data-slot={SELECTION_TOOLBAR}
      className="absolute left-0 top-0 z-10 flex h-10 items-center gap-0.5 whitespace-nowrap rounded-lg border bg-popover px-1 text-popover-foreground shadow-md"
      // Keeps focus (and the text caret) in the slide, as each button does.
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {textOn && (
        <>
          <div role="group" aria-label={tt.text} className="flex items-center gap-0.5">
            <Menu
              label={tt.font}
              className="w-28 justify-between"
              trigger={<span className="truncate text-xs">{style.font ?? tt.themeFont}</span>}
              items={FONTS.map((f) => ({ key: f, label: <span style={{ fontFamily: f }}>{f}</span>, checked: style.font === f, onSelect: () => ctl.formatText({ font: f }) }))}
            />
            <Menu
              label={tt.fontSize}
              className="w-12"
              trigger={<span className="text-xs tabular-nums">{style.size ?? '–'}</span>}
              items={SIZES.map((s) => ({ key: String(s), label: String(s), checked: style.size === s, onSelect: () => ctl.formatText({ size: s }) }))}
            />
            <Toggle label={tt.bold} active={!!style.bold} onClick={() => ctl.toggleStyle('bold')}>
              <Bold />
            </Toggle>
            <Toggle label={tt.italic} active={!!style.italic} onClick={() => ctl.toggleStyle('italic')}>
              <Italic />
            </Toggle>
            <Toggle label={tt.underline} active={!!style.underline} onClick={() => ctl.toggleStyle('underline')}>
              <Underline />
            </Toggle>
            <ColorButton label={tt.textColor} reset={tt.reset} value={style.color} onPick={(c) => ctl.formatText({ color: c })}>
              <Baseline />
            </ColorButton>
          </div>
          <Separator />
          <div role="group" aria-label={tt.paragraph} className="flex items-center gap-0.5">
            <Menu
              label={tt.align}
              trigger={align === 'center' ? <AlignCenter /> : align === 'right' ? <AlignRight /> : align === 'justify' ? <AlignJustify /> : <AlignLeft />}
              items={(['left', 'center', 'right', 'justify'] as const).map((a) => ({ key: a, label: tt.alignments[a], checked: align === a, onSelect: () => ctl.alignText(a) }))}
            />
            <IconButton label={tt.bullets} onClick={() => ctl.setBullets('bullet')}>
              <List />
            </IconButton>
            <IconButton label={tt.numbering} onClick={() => ctl.setBullets('numbered')}>
              <ListOrdered />
            </IconButton>
            <IconButton label={tt.outdent} onClick={() => ctl.changeLevel(-1)}>
              <IndentDecrease />
            </IconButton>
            <IconButton label={tt.indent} onClick={() => ctl.changeLevel(1)}>
              <IndentIncrease />
            </IconButton>
            <IconButton label={tt.link} onClick={() => ctl.openDialog('link')}>
              <Link2 />
            </IconButton>
          </div>
          <Separator />
        </>
      )}
      {shapeOn && (
        <>
          <div role="group" aria-label={tt.shape} className="flex items-center gap-0.5">
            <ColorButton label={tt.fill} reset={tt.noFill} value={fill ? `#${fill}` : undefined} onPick={(c) => ctl.setProps(ctl.selected, { fill: c ? { type: 'solid', color: rgbColor(c) } : { type: 'none' } })}>
              <PaintBucket />
            </ColorButton>
            <ColorButton
              label={tt.lineColor}
              reset={tt.noLine}
              value={lineColor ? `#${lineColor}` : undefined}
              onPick={(c) => ctl.setProps(ctl.selected, { line: c ? { ...(single?.line ?? {}), fill: { type: 'solid', color: rgbColor(c) }, width: single?.line?.width ?? 1 } : { fill: { type: 'none' } } })}
            >
              <PenLine />
            </ColorButton>
            <Menu
              label={tt.lineWeight}
              trigger={<Square />}
              // i18n-ignore: pt unit
              items={LINE_WEIGHTS.map((w) => ({ key: String(w), label: `${w} pt`, checked: single?.line?.width === w, onSelect: () => ctl.setProps(ctl.selected, { line: { ...(single?.line ?? { fill: { type: 'solid', color: { scheme: 'tx1' } } }), width: w } }) }))}
            />
          </div>
          <Separator />
        </>
      )}
      <Toggle label={tt.format} active={ctl.panel === 'format'} onClick={() => ctl.setPanel('format')}>
        <PanelRight />
      </Toggle>
    </div>
  );
}

/**
 * Puts the toolbar centred above `box` (in slide points, the frame scaled by
 * `scale`), `above` pixels clear of it; below it when the slide area has no
 * room above, and kept inside the visible part of that area. Written to the
 * element directly on every render and on scroll, so it never waits a frame.
 */
function usePlacement(bar: React.RefObject<HTMLDivElement | null>, box: Box, scale: number, above: number) {
  const latest = useRef<() => void>(() => undefined);
  const place = () => {
    const el = bar.current;
    const frame = el?.offsetParent as HTMLElement | null;
    const view = frame?.closest<HTMLElement>('[data-slot="slide-scroller"]');
    if (!el || !frame || !view) return;
    const v = view.getBoundingClientRect();
    const f = frame.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const minX = v.left - f.left + GAP;
    const maxX = v.right - f.left - GAP - w;
    const minY = v.top - f.top + GAP;
    const maxY = v.bottom - f.top - GAP - h;
    let top = box.y * scale - above - h;
    if (top < minY) top = (box.y + box.h) * scale + GAP;
    if (top > maxY) top = Math.max(minY, maxY);
    const left = Math.max(minX, Math.min((box.x + box.w / 2) * scale - w / 2, Math.max(minX, maxX)));
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
  useLayoutEffect(() => {
    latest.current = place;
    place();
  });
  useLayoutEffect(() => {
    const view = bar.current?.offsetParent?.closest('[data-slot="slide-scroller"]');
    if (!view) return;
    const onChange = () => latest.current();
    view.addEventListener('scroll', onChange, { passive: true });
    const observer = new ResizeObserver(onChange);
    observer.observe(view);
    if (bar.current) observer.observe(bar.current);
    return () => {
      view.removeEventListener('scroll', onChange);
      observer.disconnect();
    };
  }, [bar]);
}

/**
 * One tab stop for the toolbar: the arrow keys, Home and End move between its
 * buttons (the toolbar pattern). Browsers with `focusgroup` do this natively.
 */
function useRovingFocus(bar: React.RefObject<HTMLDivElement | null>) {
  const native = typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
  // Exactly one button is tabbable: the last one used, else the first. Run after every render, as buttons come and go.
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || native) return;
    const items = [...el.querySelectorAll<HTMLButtonElement>('button')];
    const current = items.find((b) => b.tabIndex === 0 && b.dataset.roving === 'on') ?? items[0];
    for (const b of items) {
      b.tabIndex = b === current ? 0 : -1;
      b.dataset.roving = b === current ? 'on' : '';
    }
  });
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    if (native) {
      el.setAttribute('focusgroup', 'toolbar wrap');
      return;
    }
    const items = () => [...el.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.disabled);
    const onFocusIn = (e: FocusEvent) => {
      const all = [...el.querySelectorAll<HTMLButtonElement>('button')];
      if (!all.includes(e.target as HTMLButtonElement)) return;
      for (const b of all) {
        b.tabIndex = b === e.target ? 0 : -1;
        b.dataset.roving = b === e.target ? 'on' : '';
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const list = items();
      const at = list.indexOf(document.activeElement as HTMLButtonElement);
      if (at < 0) return;
      const rtl = getComputedStyle(el).direction === 'rtl';
      const step: Record<string, number> = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 };
      let next: number | null = null;
      if (e.key in step) next = (at + step[e.key]! + list.length) % list.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = list.length - 1;
      if (next === null) return;
      e.preventDefault();
      list[next]!.focus();
    };
    el.addEventListener('focusin', onFocusIn);
    el.addEventListener('keydown', onKeyDown);
    return () => {
      el.removeEventListener('focusin', onFocusIn);
      el.removeEventListener('keydown', onKeyDown);
    };
  }, [bar, native]);
}
