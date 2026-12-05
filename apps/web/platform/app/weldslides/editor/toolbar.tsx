import { useSyncExternalStore, type ReactNode } from 'react';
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
  MessageSquare,
  Minus,
  MousePointer2,
  PaintBucket,
  PenLine,
  Redo2,
  Search,
  Shapes,
  Sparkles,
  Square,
  Table2,
  ChartColumn,
  GalleryVerticalEnd,
  TextCursorInput,
  Underline,
  Undo2,
  Video,
  ImagePlus,
  LayoutTemplate,
  Palette,
  Film,
  Wand2,
  History,
  PanelRight,
} from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { ColorButton, Divider, IconButton, Menu, Toggle } from '@/app/welddocs/editor/ui';
import { newLine, newShape, newTextBox, centered, SHAPE_GROUPS, type LineKind } from './model/shapes';
import type { RightPanel, SlidesController } from './model/slides-controller';
import { useEditorEnv } from './editor-env';

export const FONTS = ['Arial', 'Calibri', 'Cambria', 'Courier New', 'Georgia', 'Garamond', 'Helvetica', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
export const SIZES = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 44, 54, 72, 96];
export const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const LINE_WEIGHTS = [0.5, 1, 2, 3, 4.5, 6, 9];

/** `#rrggbb` as the engine's colour. */
export function rgbColor(hex: string): { rgb: string } {
  return { rgb: hex.replace('#', '').toUpperCase() };
}

/** What the toolbar asks of the editor around it. */
export interface ToolbarActions {
  pickPicture(): void;
  /** Opens the slide strip (on a screen too narrow to show it beside the slide); absent when it is shown. */
  toggleSlides?(): void;
}

/** The row of tools under the name: undo, zoom, insert, text, shape, and the panels on the right. */
export function Toolbar({ controller: ctl, actions }: { controller: SlidesController; actions: ToolbarActions }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tt = t.weldslides.toolbar;
  const tsh = t.weldslides.shapes;
  const { uploadMedia } = useEditorEnv();
  const ro = ctl.readOnly;
  const design = ctl.masterMode;
  const slide = { width: ctl.p.props.width, height: ctl.p.props.height };
  const style = ctl.textStyle();
  const targets = ctl.textTargets();
  const textOn = !ro && targets.length > 0;
  const para = ctl.paraProps() as { align?: string };
  const align = para.align ?? 'left';
  const single = ctl.single;
  const shapeOn = !ro && ctl.selectedElements().some((e) => e.type === 'shape' || e.type === 'connector');
  const fill = single?.fill?.type === 'solid' ? single.fill.color.rgb : undefined;
  const lineColor = single?.line?.fill?.type === 'solid' ? single.line.fill.color.rgb : undefined;

  const box = (w: number, h: number) => centered(slide, w, h);
  const insertShape = (geometry: string) => ctl.insert([newShape(geometry, box(220, 140))], { edit: false });
  const insertLine = (kind: LineKind) => ctl.insert([newLine(kind, { x: Math.round(slide.width / 2 - 100), y: Math.round(slide.height / 2), w: 200, h: 0 })]);

  const panel = (key: Exclude<RightPanel, null>, label: string, icon: ReactNode, available = true) =>
    available && (
      <Toggle key={key} label={label} active={ctl.panel === key} onClick={() => ctl.setPanel(key)}>
        {icon}
      </Toggle>
    );

  return (
    <div className="flex h-11 shrink-0 items-center gap-0.5 overflow-x-auto border-b bg-muted/30 px-2" role="toolbar" aria-label={tt.label} data-slot="slides-toolbar">
      {actions.toggleSlides && (
        <>
          <IconButton label={t.weldslides.narrow.slides} onClick={actions.toggleSlides}>
            <GalleryVerticalEnd />
          </IconButton>
          <Divider />
        </>
      )}
      <IconButton label={tt.undo} onClick={() => ctl.undo()} disabled={!ctl.canUndo || ro}>
        <Undo2 />
      </IconButton>
      <IconButton label={tt.redo} onClick={() => ctl.redo()} disabled={!ctl.canRedo || ro}>
        <Redo2 />
      </IconButton>
      <Menu
        label={tt.zoom}
        trigger={<span className="w-10 text-xs tabular-nums">{ctl.zoom === 'fit' ? tt.fit : `${Math.round(ctl.zoom * 100)}%`}</span>}
        items={[
          { key: 'fit', label: tt.fit, checked: ctl.zoom === 'fit', onSelect: () => ctl.setZoom('fit') },
          ...ZOOMS.map((z) => ({ key: String(z), label: `${Math.round(z * 100)}%`, checked: ctl.zoom === z, onSelect: () => ctl.setZoom(z) })),
        ]}
      />
      <Divider />

      <IconButton label={tt.select} onClick={() => ctl.clearSelection()}>
        <MousePointer2 />
      </IconButton>
      <IconButton label={tt.textBox} disabled={ro} onClick={() => ctl.insert([newTextBox(box(360, 60))], { edit: true })}>
        <TextCursorInput />
      </IconButton>
      <Menu
        label={tt.shape}
        disabled={ro}
        trigger={<Shapes />}
        sections={SHAPE_GROUPS.map((g) => ({
          title: tsh.groups[g.key],
          items: g.shapes.map((s) => ({ key: s, label: (tsh.names as Record<string, string>)[s] ?? s, onSelect: () => insertShape(s) })),
        }))}
      />
      <Menu
        label={tt.line}
        disabled={ro}
        trigger={<Minus />}
        items={(['line', 'arrow', 'elbow', 'curve'] as LineKind[]).map((k) => ({ key: k, label: tsh.lines[k], onSelect: () => insertLine(k) }))}
      />
      {uploadMedia && (
        <IconButton label={tt.image} disabled={ro} onClick={actions.pickPicture}>
          <ImagePlus />
        </IconButton>
      )}
      <IconButton label={tt.table} disabled={ro} onClick={() => ctl.openDialog('table')}>
        <Table2 />
      </IconButton>
      <IconButton label={t.weldslides.menu.chart} disabled={ro} onClick={() => ctl.openDialog('chart')}>
        <ChartColumn />
      </IconButton>
      <IconButton label={tt.video} disabled={ro} onClick={() => ctl.openDialog('video')}>
        <Video />
      </IconButton>
      <IconButton label={tt.poll} disabled={ro || design} onClick={() => ctl.openDialog('poll')}>
        <Sparkles />
      </IconButton>
      <Divider />

      <Menu
        label={tt.font}
        disabled={!textOn}
        className="w-28 justify-between"
        trigger={<span className="truncate text-xs">{style.font ?? tt.themeFont}</span>}
        items={FONTS.map((f) => ({ key: f, label: <span style={{ fontFamily: f }}>{f}</span>, checked: style.font === f, onSelect: () => ctl.formatText({ font: f }) }))}
      />
      <Menu
        label={tt.fontSize}
        disabled={!textOn}
        className="w-12"
        trigger={<span className="text-xs tabular-nums">{style.size ?? '–'}</span>}
        items={SIZES.map((s) => ({ key: String(s), label: String(s), checked: style.size === s, onSelect: () => ctl.formatText({ size: s }) }))}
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
        trigger={align === 'center' ? <AlignCenter /> : align === 'right' ? <AlignRight /> : align === 'justify' ? <AlignJustify /> : <AlignLeft />}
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
      <span className="mx-auto" />
      <IconButton label={tt.find} onClick={() => ctl.openFind()}>
        <Search />
      </IconButton>
      <Divider />
      <IconButton label={tt.layouts} disabled={ro || design} onClick={() => ctl.openDialog('layouts')}>
        <LayoutTemplate />
      </IconButton>
      {panel('themes', tt.themes, <Palette />)}
      {!design && panel('transitions', tt.transitions, <Film />)}
      {!design && panel('animations', tt.animations, <Wand2 />)}
      {panel('format', tt.format, <PanelRight />)}
      {panel('comments', tt.comments, <MessageSquare />, ctl.commentsAvailable)}
      {panel('versions', tt.versions, <History />, ctl.versionsAvailable)}
      {panel('ai', tt.ai, <Sparkles />, ctl.aiAvailable && !ro)}
    </div>
  );
}
