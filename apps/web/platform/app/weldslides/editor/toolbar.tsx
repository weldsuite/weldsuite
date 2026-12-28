import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  PaintBucket,
  PanelRight,
  PenLine,
  Redo2,
  Shapes,
  Square,
  Table2,
  TextCursorInput,
  Underline,
  Undo2,
} from 'lucide-react';
import { stepZoom, ToolbarZoom } from '@weldsuite/ui/components/toolbar-zoom';
import { useI18n } from '@/lib/i18n/provider';
import { ColorButton, Divider, IconButton, Menu, Toggle } from '@/app/welddocs/editor/ui';
import { centered, newLine, newShape, newTextBox, SHAPE_GROUPS, type LineKind } from './model/shapes';
import type { SlidesController } from './model/slides-controller';
import { useEditorEnv } from './editor-env';

export const FONTS = ['Arial', 'Calibri', 'Cambria', 'Courier New', 'Georgia', 'Garamond', 'Helvetica', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
export const SIZES = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 44, 54, 72, 96];
export const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const LINE_WEIGHTS = [0.5, 1, 2, 3, 4.5, 6, 9];
const LINE_KINDS: LineKind[] = ['line', 'arrow', 'elbow', 'curve'];

/** `#rrggbb` as the engine's colour. */
export function rgbColor(hex: string): { rgb: string } {
  return { rgb: hex.replace('#', '').toUpperCase() };
}

/** What the toolbar asks of the editor around it. */
export interface ToolbarActions {
  pickPicture(): void;
}

/**
 * A press on the toolbar itself (a gap, a greyed-out button) leaves the caret
 * and the selection in the slide; its fields still take focus.
 */
function keepSlideFocus(e: React.MouseEvent) {
  if ((e.target as HTMLElement).closest('input, textarea, select')) return;
  e.preventDefault();
}

/**
 * The row of tools under the name, as in WeldDocs: undo and redo, then
 * inserting, text, paragraph and shape formatting, the Format panel, and the
 * zoom at the right end. It
 * is always there; what doesn't apply to the selection is greyed out. The
 * menus are in the header, as in WeldDocs.
 */
export function Toolbar({ controller: ctl, actions }: Readonly<{ controller: SlidesController; actions: ToolbarActions }>) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tt = t.weldslides.toolbar;
  const tm = t.weldslides.menu;
  const tsh = t.weldslides.shapes;
  const { uploadMedia } = useEditorEnv();
  const bar = useRef<HTMLDivElement>(null);
  useRovingFocus(bar);
  const ro = ctl.readOnly;
  const slide = { width: ctl.p.props.width, height: ctl.p.props.height };
  const style = ctl.textStyle();
  const size = ctl.textSize();
  const textOn = !ro && ctl.textTargets().length > 0;
  const para = ctl.paraProps() as { align?: string };
  const align = para.align ?? 'left';
  const single = ctl.single;
  const shapeOn = !ro && ctl.selectedElements().some((e) => e.type === 'shape' || e.type === 'connector');
  const fill = single?.fill?.type === 'solid' ? single.fill.color.rgb : undefined;
  const lineColor = single?.line?.fill?.type === 'solid' ? single.line.fill.color.rgb : undefined;
  // The level stepped from: the fitted one while the slide fits the window (read on the click: the canvas measures it).
  const level = () => (ctl.zoom === 'fit' ? ctl.fitScale : ctl.zoom);
  const zoom = level();

  const box = (w: number, h: number) => centered(slide, w, h);
  const insertLine = (kind: LineKind) => ctl.insert([newLine(kind, { x: Math.round(slide.width / 2 - 100), y: Math.round(slide.height / 2), w: 200, h: 0 })]);

  return (
    <div ref={bar} className="flex h-12 shrink-0 items-center border-b bg-muted/30" role="toolbar" aria-label={tt.label} data-slot="slides-toolbar" onMouseDown={keepSlideFocus}>
      {/* The controls scroll on a narrow window. */}
      <div className="flex h-full min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-2">
        <IconButton label={tm.undo} onClick={() => ctl.undo()} disabled={ro || !ctl.canUndo}>
          <Undo2 />
        </IconButton>
        <IconButton label={tm.redo} onClick={() => ctl.redo()} disabled={ro || !ctl.canRedo}>
          <Redo2 />
        </IconButton>
        <Divider />

        <IconButton label={tm.textBox} disabled={ro} onClick={() => ctl.insert([newTextBox(box(360, 60))], { edit: true })}>
          <TextCursorInput />
        </IconButton>
        <Menu
          label={tt.shape}
          disabled={ro}
          trigger={<Shapes />}
          sections={SHAPE_GROUPS.map((g) => ({
            title: tsh.groups[g.key],
            items: g.shapes.map((s) => ({ key: s, label: (tsh.names as Record<string, string>)[s] ?? s, onSelect: () => ctl.insert([newShape(s, box(220, 140))], { edit: false }) })),
          }))}
        />
        <Menu label={tt.line} disabled={ro} trigger={<Minus />} items={LINE_KINDS.map((k) => ({ key: k, label: tsh.lines[k], onSelect: () => insertLine(k) }))} />
        {uploadMedia && (
          <IconButton label={tm.image} disabled={ro} onClick={actions.pickPicture}>
            <ImagePlus />
          </IconButton>
        )}
        <IconButton label={tm.table} disabled={ro} onClick={() => ctl.openDialog('table')}>
          <Table2 />
        </IconButton>
        <Divider />

        <Menu
          label={tt.font}
          disabled={!textOn}
          className="gap-1 pl-2 pr-1.5"
          trigger={<span className="max-w-40 truncate text-xs">{style.font ?? tt.themeFont}</span>}
          items={FONTS.map((f) => ({ key: f, label: <span style={{ fontFamily: f }}>{f}</span>, checked: style.font === f, onSelect: () => ctl.formatText({ font: f }) }))}
        />
        <Menu
          label={tt.fontSize}
          disabled={!textOn}
          className="w-12"
          trigger={<span className="text-xs tabular-nums">{size === undefined ? '–' : Math.round(size * 10) / 10}</span>}
          items={SIZES.map((s) => ({ key: String(s), label: String(s), checked: size === s, onSelect: () => ctl.formatText({ size: s }) }))}
        />
        <Toggle label={tt.bold} active={!!style.bold} disabled={!textOn} onClick={() => ctl.toggleStyle('bold')}>
          <Bold />
        </Toggle>
        <Toggle label={tt.italic} active={!!style.italic} disabled={!textOn} onClick={() => ctl.toggleStyle('italic')}>
          <Italic />
        </Toggle>
        <Toggle label={tt.underline} active={!!style.underline} disabled={!textOn} onClick={() => ctl.toggleStyle('underline')}>
          <Underline />
        </Toggle>
        <ColorButton label={tt.textColor} reset={tt.reset} value={style.color} disabled={!textOn} onPick={(c) => ctl.formatText({ color: c })}>
          <Baseline />
        </ColorButton>
        <Divider />

        <Menu
          label={tt.align}
          disabled={!textOn}
          trigger={alignIcon(align)}
          items={(['left', 'center', 'right', 'justify'] as const).map((a) => ({ key: a, label: tt.alignments[a], checked: align === a, onSelect: () => ctl.alignText(a) }))}
        />
        <IconButton label={tt.bullets} disabled={!textOn} onClick={() => ctl.setBullets('bullet')}>
          <List />
        </IconButton>
        <IconButton label={tt.numbering} disabled={!textOn} onClick={() => ctl.setBullets('numbered')}>
          <ListOrdered />
        </IconButton>
        <IconButton label={tt.outdent} disabled={!textOn} onClick={() => ctl.changeLevel(-1)}>
          <IndentDecrease />
        </IconButton>
        <IconButton label={tt.indent} disabled={!textOn} onClick={() => ctl.changeLevel(1)}>
          <IndentIncrease />
        </IconButton>
        <IconButton label={tt.link} disabled={ro || (!textOn && !single)} onClick={() => ctl.openDialog('link')}>
          <Link2 />
        </IconButton>
        <Divider />

        <ColorButton label={tt.fill} reset={tt.noFill} value={fill ? `#${fill}` : undefined} disabled={!shapeOn} onPick={(c) => ctl.setProps(ctl.selected, { fill: c ? { type: 'solid', color: rgbColor(c) } : { type: 'none' } })}>
          <PaintBucket />
        </ColorButton>
        <ColorButton
          label={tt.lineColor}
          reset={tt.noLine}
          value={lineColor ? `#${lineColor}` : undefined}
          disabled={!shapeOn}
          onPick={(c) => ctl.setProps(ctl.selected, { line: c ? { ...(single?.line ?? {}), fill: { type: 'solid', color: rgbColor(c) }, width: single?.line?.width ?? 1 } : { fill: { type: 'none' } } })}
        >
          <PenLine />
        </ColorButton>
        <Menu
          label={tt.lineWeight}
          disabled={!shapeOn}
          trigger={<Square />}
          // i18n-ignore: pt unit
          items={LINE_WEIGHTS.map((w) => ({ key: String(w), label: `${w} pt`, checked: single?.line?.width === w, onSelect: () => ctl.setProps(ctl.selected, { line: { ...(single?.line ?? { fill: { type: 'solid', color: { scheme: 'tx1' } } }), width: w } }) }))}
        />
        <Divider />

        <Toggle label={tt.format} active={ctl.panel === 'format'} onClick={() => ctl.setPanel('format')}>
          <PanelRight />
        </Toggle>
      </div>
      <ToolbarZoom
        className="pr-2"
        zoom={zoom}
        valueText={ctl.zoom === 'fit' ? tt.fit : undefined}
        labels={{ group: tt.zoom, zoomOut: tt.zoomOut, zoomIn: tt.zoomIn, reset: tm.fit }}
        canZoomOut={zoom > ZOOMS[0]! + 0.001}
        canZoomIn={zoom < ZOOMS.at(-1)! - 0.001}
        onZoomOut={() => ctl.setZoom(stepZoom(ZOOMS, level(), -1))}
        onZoomIn={() => ctl.setZoom(stepZoom(ZOOMS, level(), 1))}
        onReset={() => ctl.setZoom('fit')}
      />
    </div>
  );
}

function alignIcon(align: string) {
  if (align === 'center') return <AlignCenter />;
  if (align === 'right') return <AlignRight />;
  if (align === 'justify') return <AlignJustify />;
  return <AlignLeft />;
}

/**
 * One tab stop for the toolbar: the arrow keys, Home and End move between its
 * buttons (the toolbar pattern), skipping the greyed-out ones. Browsers with
 * `focusgroup` do this natively.
 */
function useRovingFocus(bar: React.RefObject<HTMLDivElement | null>) {
  const native = typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
  // Exactly one enabled button is tabbable: the last one used, else the first. Run after every render, as buttons come, go and grey out.
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || native) return;
    const items = [...el.querySelectorAll<HTMLButtonElement>('button')];
    const enabled = items.filter((b) => !b.disabled);
    const current = enabled.find((b) => b.dataset.roving === 'on') ?? enabled[0];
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
