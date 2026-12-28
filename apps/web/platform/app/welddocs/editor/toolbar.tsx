import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  Baseline,
  Bold,
  Check,
  ChevronDown,
  Eye,
  FilePen,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  MessageSquarePlus,
  Minus,
  Pencil,
  Plus,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  Underline,
  Undo2,
  UnfoldVertical,
} from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { stepZoom, ToolbarZoom } from '@weldsuite/ui/components/toolbar-zoom';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';
import type { DocController, EditMode } from './model/doc-controller';
import { TableButton } from './table-picker';
import { ColorButton, Divider, IconButton, Menu, Toggle, useCloseAutoFocus } from './ui';

export const FONTS = ['Arial', 'Calibri', 'Cambria', 'Comic Sans MS', 'Courier New', 'Georgia', 'Garamond', 'Helvetica', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
const SIZES = [8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, 72, 96];
export const ZOOMS = [0.5, 0.75, 0.9, 1, 1.25, 1.5, 2];
export const PARAGRAPH_STYLES = ['normal', 'title', 'subtitle', 'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6', 'quote', 'code'] as const;
const LINE_HEIGHTS = [1, 1.15, 1.5, 2];
const MODES: EditMode[] = ['editing', 'suggesting', 'viewing'];
const MODE_ICONS: Record<EditMode, React.ReactNode> = { editing: <Pencil />, suggesting: <FilePen />, viewing: <Eye /> };

/** The row of formatting controls under the name, with the zoom at its right end (the menus are in the header, before the mode menu). */
export function Toolbar({ controller }: { controller: DocController }) {
  useSyncExternalStore(controller.subscribe, controller.getVersion);
  const { t } = useI18n();
  const tt = t.welddocs.toolbar;
  const ts = t.welddocs.styles;
  const tr = t.welddocs.review;
  const ro = controller.readOnly;
  const style = controller.textStyle();
  const para = controller.paragraph();
  const paragraphStyle = controller.paragraphStyle();
  const align = para.align ?? 'left';

  return (
    <div
      className="flex shrink-0 items-start border-b bg-muted/30 @3xl/editor:h-12 @3xl/editor:items-center"
      role="toolbar"
      aria-label={t.welddocs.title}
      onMouseDown={keepTypingFocus}
    >
      {/* On a phone the controls wrap, so none is out of sight; on a wider window that is still too narrow they scroll. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 px-2 py-1.5 @3xl/editor:h-full @3xl/editor:flex-nowrap @3xl/editor:overflow-x-auto @3xl/editor:py-0">
        <IconButton label={tt.undo} onClick={() => controller.undo()} disabled={ro || !controller.canUndo}>
          <Undo2 />
        </IconButton>
        <IconButton label={tt.redo} onClick={() => controller.redo()} disabled={ro || !controller.canRedo}>
          <Redo2 />
        </IconButton>
        <Divider />
        <Menu
          label={tt.styles}
          disabled={ro}
          className="gap-1 pl-2 pr-1.5"
          trigger={<span className="max-w-40 truncate text-left text-xs">{paragraphStyle ? (ts[paragraphStyle as keyof typeof ts] ?? controller.doc.styles.get(paragraphStyle)?.name) : ''}</span>}
          items={PARAGRAPH_STYLES.map((id) => ({
            key: id,
            label: <StylePreview controller={controller} id={id} label={ts[id]} />,
            checked: paragraphStyle === id,
            onSelect: () => controller.setParagraphStyle(id),
          }))}
        />
        <Divider />
        <Menu
          label={tt.font}
          disabled={ro}
          className="gap-1 pl-2 pr-1.5"
          trigger={<span className="max-w-40 truncate text-left text-xs" style={{ fontFamily: style.font }}>{style.font}</span>}
          items={FONTS.map((font) => ({ key: font, label: <span style={{ fontFamily: font }}>{font}</span>, checked: style.font === font, onSelect: () => controller.setTextStyle({ font }) }))}
        />
        <Divider />
        <IconButton label={tt.decreaseSize} onClick={() => controller.setTextStyle({ size: stepSize(style.size, -1) })} disabled={ro}>
          <Minus />
        </IconButton>
        <SizeInput controller={controller} size={style.size} label={tt.fontSize} disabled={ro} />
        <IconButton label={tt.increaseSize} onClick={() => controller.setTextStyle({ size: stepSize(style.size, 1) })} disabled={ro}>
          <Plus />
        </IconButton>
        <Divider />
        <Toggle label={tt.bold} active={controller.isActive('bold')} onClick={() => controller.toggle('bold')} disabled={ro}>
          <Bold />
        </Toggle>
        <Toggle label={tt.italic} active={controller.isActive('italic')} onClick={() => controller.toggle('italic')} disabled={ro}>
          <Italic />
        </Toggle>
        <Toggle label={tt.underline} active={controller.isActive('underline')} onClick={() => controller.toggle('underline')} disabled={ro}>
          <Underline />
        </Toggle>
        <Toggle label={tt.strikethrough} active={controller.isActive('strike')} onClick={() => controller.toggle('strike')} disabled={ro}>
          <Strikethrough />
        </Toggle>
        <ColorButton label={tt.textColor} reset={tt.resetColor} value={style.color} onPick={(color) => controller.setTextStyle({ color })} disabled={ro}>
          <Baseline />
        </ColorButton>
        <ColorButton label={tt.highlightColor} reset={tt.none} value={style.highlight} onPick={(highlight) => controller.setTextStyle({ highlight })} disabled={ro}>
          <Highlighter />
        </ColorButton>
        <Divider />
        <IconButton label={tt.link} onClick={() => controller.openDialog('link')} disabled={ro}>
          <Link2 />
        </IconButton>
        <IconButton label={tt.image} onClick={() => controller.openDialog('image')} disabled={ro}>
          <ImagePlus />
        </IconButton>
        <TableButton controller={controller} label={tt.table} disabled={ro} />
        <IconButton label={/* i18n-ignore: key combination */ `${tr.addComment} (Ctrl+Alt+M)`} onClick={() => controller.startComment()} disabled={!controller.commentsAvailable || (ro && !controller.canComment)}>
          <MessageSquarePlus />
        </IconButton>
        <Divider />
        <Menu
          label={tt.align}
          disabled={ro}
          trigger={alignIcon(align)}
          items={[
            { key: 'left', label: tt.alignLeft, checked: align === 'left', onSelect: () => controller.setParagraph({ align: null }) },
            { key: 'center', label: tt.alignCenter, checked: align === 'center', onSelect: () => controller.setParagraph({ align: 'center' }) },
            { key: 'right', label: tt.alignRight, checked: align === 'right', onSelect: () => controller.setParagraph({ align: 'right' }) },
            { key: 'justify', label: tt.justify, checked: align === 'justify', onSelect: () => controller.setParagraph({ align: 'justify' }) },
          ]}
        />
        <Menu
          label={tt.lineSpacing}
          disabled={ro}
          trigger={<UnfoldVertical />}
          sections={[
            {
              items: LINE_HEIGHTS.map((h) => ({
                key: String(h),
                label: h === 1 ? tt.single : String(h),
                checked: Math.abs((para.lineHeight ?? 1) - h) < 0.01 && !para.lineHeightExact,
                onSelect: () => controller.setParagraph({ lineHeight: h, lineHeightExact: null }),
              })),
            },
            {
              items: [
                (para.spaceBefore ?? 0) > 0
                  ? { key: 'rb', label: tt.spacingRemoveBefore, onSelect: () => controller.setParagraph({ spaceBefore: 0 }) }
                  : { key: 'ab', label: tt.spacingAddBefore, onSelect: () => controller.setParagraph({ spaceBefore: 10 }) },
                (para.spaceAfter ?? 0) > 0
                  ? { key: 'ra', label: tt.spacingRemoveAfter, onSelect: () => controller.setParagraph({ spaceAfter: 0 }) }
                  : { key: 'aa', label: tt.spacingAddAfter, onSelect: () => controller.setParagraph({ spaceAfter: 10 }) },
              ],
            },
          ]}
        />
        <Toggle label={tt.checklist} active={listKind(controller) === 'check'} onClick={() => controller.toggleList('check')} disabled={ro}>
          <ListChecks />
        </Toggle>
        <Toggle label={tt.bulleted} active={listKind(controller) === 'bullet'} onClick={() => controller.toggleList('bullet')} disabled={ro}>
          <List />
        </Toggle>
        <Toggle label={tt.numbered} active={listKind(controller) === 'numbered'} onClick={() => controller.toggleList('numbered')} disabled={ro}>
          <ListOrdered />
        </Toggle>
        <IconButton label={tt.decreaseIndent} onClick={() => controller.indent(-1)} disabled={ro}>
          <IndentDecrease />
        </IconButton>
        <IconButton label={tt.increaseIndent} onClick={() => controller.indent(1)} disabled={ro}>
          <IndentIncrease />
        </IconButton>
        <IconButton label={tt.clearFormatting} onClick={() => controller.clearFormatting()} disabled={ro}>
          <RemoveFormatting />
        </IconButton>
      </div>
      <ToolbarZoom
        // A phone has it under View.
        className="hidden pr-2 @3xl/editor:flex"
        zoom={controller.zoom}
        labels={{ group: tt.zoom, zoomOut: tt.zoomOut, zoomIn: tt.zoomIn, reset: tt.zoomReset }}
        canZoomOut={controller.zoom > ZOOMS[0]! + 0.001}
        canZoomIn={controller.zoom < ZOOMS.at(-1)! - 0.001}
        onZoomOut={() => controller.setZoom(stepZoom(ZOOMS, controller.zoom, -1))}
        onZoomIn={() => controller.setZoom(stepZoom(ZOOMS, controller.zoom, 1))}
        onReset={() => controller.setZoom(1)}
      />
    </div>
  );
}

/** Editing, suggesting or viewing: an outline header button next to Share, like the other editors' header buttons. */
export function ModeMenu({ controller }: { controller: DocController }) {
  const { t } = useI18n();
  const tr = t.welddocs.review;
  const onCloseAutoFocus = useCloseAutoFocus();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" className="h-8" onMouseDown={(e) => e.preventDefault()}>
          {tr.modes[controller.editMode]}
          <ChevronDown className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44" onCloseAutoFocus={onCloseAutoFocus}>
        {MODES.map((mode) => (
          // Someone who may not edit stays in viewing.
          <DropdownMenuItem
            key={mode}
            role="menuitemradio"
            aria-checked={controller.editMode === mode}
            disabled={mode !== 'viewing' && !controller.mayEdit}
            onSelect={() => controller.setEditMode(mode)}
          >
            {MODE_ICONS[mode]}
            {tr.modes[mode]}
            {controller.editMode === mode && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A style's name in its own weight and font, sized relative to normal text.
 * Normal text reads at the menu's own 14px, and each point a style is larger
 * or smaller than normal moves it 0.6px (Title 23px, Heading 1 19px), so the
 * menu stays readable without a 26pt title. Not in its colour: that is picked
 * for a white page (the greys of Subtitle, Heading 3–6 and Quote), and is
 * unreadable on a dark menu.
 */
function StylePreview({ controller, id, label }: { controller: DocController; id: string; label: string }) {
  const s = controller.doc.styles.get(id);
  const normal = controller.doc.styles.get('normal')?.text?.size ?? 11;
  const size = Math.round(Math.min(24, Math.max(12, 14 + ((s?.text?.size ?? normal) - normal) * 0.6)));
  return (
    <span style={{ fontSize: `${size}px`, fontWeight: s?.text?.bold ? 700 : undefined, fontStyle: s?.text?.italic ? 'italic' : undefined, fontFamily: s?.text?.font }}>
      {label}
    </span>
  );
}

function SizeInput({ controller, size, label, disabled }: { controller: DocController; size: number; label: string; disabled: boolean }) {
  const [draft, setDraft] = useState(String(size));
  useEffect(() => setDraft(String(Math.round(size * 10) / 10)), [size]);
  const commit = () => {
    const n = Number(draft);
    if (Number.isFinite(n) && n >= 1 && n <= 400 && n !== size) controller.setTextStyle({ size: n });
    else setDraft(String(size));
  };
  return (
    <input
      aria-label={label}
      value={draft}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
      className="h-7 w-9 rounded-md bg-transparent text-center text-xs tabular-nums outline-none hover:bg-accent focus:bg-accent"
    />
  );
}

/**
 * A press on the toolbar itself (a gap, a greyed-out button, which takes no
 * clicks) leaves typing in the document; its fields (the font size) still
 * take focus.
 */
export function keepTypingFocus(e: React.MouseEvent) {
  if ((e.target as HTMLElement).closest('input, textarea, select')) return;
  e.preventDefault();
}

function stepSize(size: number, dir: 1 | -1): number {
  if (dir > 0) return SIZES.find((s) => s > size) ?? Math.min(400, size + 12);
  return [...SIZES].reverse().find((s) => s < size) ?? Math.max(1, size - 1);
}

function listKind(controller: DocController): string | null {
  const list = controller.paragraph().list;
  if (!list) return null;
  const f = controller.doc.lists.get(list.id)?.levels[0]?.format;
  if (!f) return null;
  if (f === 'bullet' || f === 'check') return f;
  return 'numbered';
}

function alignIcon(align: string) {
  if (align === 'center') return <TextAlignCenter />;
  if (align === 'right') return <TextAlignEnd />;
  if (align === 'justify') return <TextAlignJustify />;
  return <TextAlignStart />;
}
