import { Fragment, useSyncExternalStore } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';
import { MENU_EDGE_GAP, MenuEntry, useCloseAutoFocus, type MenuItemSpec } from '@/app/welddocs/editor/ui';
import { PLACEHOLDER_TYPES } from '@weldsuite/slides-engine';
import { newLine, newShape, newTextBox, centered, SHAPE_GROUPS, type LineKind } from './model/shapes';
import type { SlidesController } from './model/slides-controller';
import { useEditorEnv } from './editor-env';
import { pasteRemembered, pasteText } from './model/clipboard';
import { ZOOMS } from './toolbar';

/** What the menus ask of the page around the editor. */
export interface MenuActions {
  present(fromStart: boolean): void;
  /** Opens the presenter view (notes, timer, next slide); absent in the preview. */
  presenterView?(): void;
  download(): void;
  pickPicture(): void;
  /** Opens the file picker to put another image in a picture's place. */
  replacePicture(id: string): void;
  /** Opens the slide strip on a screen too narrow to show it beside the slide; absent when it is shown. */
  toggleSlides?(): void;
}

/** A menu entry that opens a submenu: its items in groups, a group with a title shows it. */
interface SubmenuSpec {
  key: string;
  label: string;
  disabled?: boolean;
  groups: { title?: string; items: MenuItemSpec[] }[];
}

type Entry = MenuItemSpec | SubmenuSpec;

function Submenu({ spec }: Readonly<{ spec: SubmenuSpec }>) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={spec.disabled}>{spec.label}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent collisionPadding={MENU_EDGE_GAP} className="max-h-[70vh] min-w-48 overflow-y-auto">
        {spec.groups.map((group, i) => (
          <Fragment key={group.title ?? i}>
            {i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuGroup>
              {group.title && <DropdownMenuLabel>{group.title}</DropdownMenuLabel>}
              {group.items.map((item) => (
                <MenuEntry key={item.key} item={item} />
              ))}
            </DropdownMenuGroup>
          </Fragment>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function TextMenu({ label, sections }: Readonly<{ label: string; sections: Entry[][] }>) {
  const onCloseAutoFocus = useCloseAutoFocus();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="px-2.5 font-normal data-[state=open]:bg-accent dark:data-[state=open]:bg-accent/50" onMouseDown={(e) => e.preventDefault()}>
          {label}
        </Button>
      </DropdownMenuTrigger>
      {/* The menus sit on the right of the header, as WeldDocs' sit at its
          toolbar's end: each opens under its own button, running leftwards, and
          keeps clear of the window's edge. */}
      <DropdownMenuContent align="end" collisionPadding={MENU_EDGE_GAP} className="min-w-60" onCloseAutoFocus={onCloseAutoFocus}>
        {sections
          .filter((items) => items.length)
          .map((items, i) => (
            <Fragment key={i}>
              {i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuGroup>
                {items.map((entry) => ('groups' in entry ? <Submenu key={entry.key} spec={entry} /> : <MenuEntry key={entry.key} item={entry} />))}
              </DropdownMenuGroup>
            </Fragment>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * File, Edit, View, Insert, Slide, Format and Arrange, as in PowerPoint and
 * Google Slides, in the header. With the formatting on the toolbar that floats
 * over the selection, everything else the editor does is here (the keyboard
 * shortcuts open with Ctrl+/).
 */
export function MenuBar({ controller: ctl, actions }: { controller: SlidesController; actions: MenuActions }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tm = t.weldslides.menu;
  const tt = t.weldslides.toolbar;
  const tsh = t.weldslides.shapes;
  const { deckId, uploadMedia } = useEditorEnv();
  const ro = ctl.readOnly;
  const design = ctl.masterMode;
  const single = ctl.single;
  const hasSelection = ctl.selected.length > 0;
  const multi = ctl.selected.length > 1;
  const slides = ctl.slides();
  const current = ctl.slide;
  const index = slides.findIndex((s) => s.id === ctl.slideId);
  const slideSize = { width: ctl.p.props.width, height: ctl.p.props.height };
  const copyCommand = (command: 'copy' | 'cut' | 'paste') => {
    ctl.returnFocus();
    // Fires the clipboard event on the focused text input, which the canvas handles.
    if (command === 'paste') {
      if (!ctl.editing && pasteRemembered(ctl)) return;
      void navigator.clipboard?.readText().then((text) => text && (ctl.editing ? ctl.typeText(text) : pasteText(ctl, text)));
    }
    else document.execCommand(command);
  };

  const item = (key: string, label: string, onSelect: () => void, extra: Partial<MenuItemSpec> = {}): MenuItemSpec => ({ key, label, onSelect, ...extra });
  const box = (w: number, h: number) => centered(slideSize, w, h);
  const shapes: SubmenuSpec = {
    key: 'shape',
    label: tt.shape,
    disabled: ro,
    groups: SHAPE_GROUPS.map((g) => ({
      title: tsh.groups[g.key],
      items: g.shapes.map((s) => item(s, (tsh.names as Record<string, string>)[s] ?? s, () => ctl.insert([newShape(s, box(220, 140))], { edit: false }))),
    })),
  };
  const lines: SubmenuSpec = {
    key: 'line',
    label: tt.line,
    disabled: ro,
    groups: [
      {
        items: (['line', 'arrow', 'elbow', 'curve'] as LineKind[]).map((k) =>
          item(k, tsh.lines[k], () => ctl.insert([newLine(k, { x: Math.round(slideSize.width / 2 - 100), y: Math.round(slideSize.height / 2), w: 200, h: 0 })])),
        ),
      },
    ],
  };
  const zoom: SubmenuSpec = {
    key: 'zoom',
    label: tt.zoom,
    groups: [
      { items: [item('fit', tm.fit, () => ctl.setZoom('fit'), { checked: ctl.zoom === 'fit' })] },
      { items: ZOOMS.map((z) => item(String(z), `${Math.round(z * 100)}%`, () => ctl.setZoom(z), { checked: ctl.zoom === z })) },
    ],
  };

  return (
    <div className="flex shrink-0 items-center gap-0.5" role="menubar" aria-label={tm.label} data-slot="slides-menubar">
      <TextMenu
        label={tm.file}
        sections={[
          [item('present', tm.present, () => actions.present(true)), item('presentCurrent', tm.presentCurrent, () => actions.present(false)), ...(actions.presenterView ? [item('presenterView', tm.presenterView, () => actions.presenterView?.())] : [])],
          [
            item('download', tm.downloadPptx, actions.download),
            item('export', tm.export, () => ctl.openDialog('export')),
            ...(deckId ? [item('publish', tm.publish, () => ctl.openDialog('publish'))] : []),
          ],
          [item('slideSize', tm.slideSize, () => ctl.openDialog('slideSize'), { disabled: ro })],
          ...(ctl.versionsAvailable ? [[item('versions', tm.versionHistory, () => ctl.setPanel('versions'))]] : []),
        ]}
      />
      <TextMenu
        label={tm.edit}
        sections={[
          [item('undo', tm.undo, () => ctl.undo(), { disabled: ro || !ctl.canUndo }), item('redo', tm.redo, () => ctl.redo(), { disabled: ro || !ctl.canRedo })],
          [
            item('cut', tm.cut, () => copyCommand('cut'), { disabled: ro || !hasSelection }),
            item('copy', tm.copy, () => copyCommand('copy'), { disabled: !hasSelection }),
            item('paste', tm.paste, () => copyCommand('paste'), { disabled: ro }),
          ],
          [
            item('selectAll', tm.selectAll, () => (ctl.editing ? ctl.selectAllText() : ctl.selectAllElements())),
            item('duplicate', tm.duplicate, () => ctl.duplicateSelected(), { disabled: ro || !hasSelection }),
            item('delete', tm.delete, () => ctl.deleteSelected(), { disabled: ro || !hasSelection }),
          ],
          [item('find', tm.findReplace, () => ctl.openFind())],
        ]}
      />
      <TextMenu
        label={tm.view}
        sections={[
          [zoom],
          ...(actions.toggleSlides ? [[item('slides', t.weldslides.narrow.slides, actions.toggleSlides)]] : []),
          [
            item('notes', tm.speakerNotes, () => ctl.toggle('showNotes'), { checked: ctl.showNotes }),
            item('grid', tm.gridlines, () => ctl.toggle('showGrid'), { checked: ctl.showGrid }),
            item('guides', tm.guides, () => ctl.toggle('showGuides'), { checked: ctl.showGuides }),
            item('snap', tm.snap, () => ctl.toggle('snap'), { checked: ctl.snap }),
          ],
          [
            item('outline', tm.outline, () => ctl.setPanel('outline'), { checked: ctl.panel === 'outline', disabled: design }),
            ...(ctl.commentsAvailable ? [item('comments', tt.comments, () => ctl.setPanel('comments'), { checked: ctl.panel === 'comments' })] : []),
          ],
          [design ? item('closeMaster', tm.closeMaster, () => ctl.closeMaster()) : item('master', tm.slideMaster, () => ctl.openMaster())],
        ]}
      />
      <TextMenu
        label={tm.insert}
        sections={[
          [
            item('textBox', tm.textBox, () => ctl.insert([newTextBox(box(360, 60))], { edit: true }), { disabled: ro }),
            shapes,
            lines,
            ...(uploadMedia ? [item('image', tm.image, actions.pickPicture, { disabled: ro })] : []),
            item('table', tm.table, () => ctl.openDialog('table'), { disabled: ro }),
            item('chart', tm.chart, () => ctl.openDialog('chart'), { disabled: ro }),
            item('video', tm.video, () => ctl.openDialog('video'), { disabled: ro }),
            item('poll', tm.poll, () => ctl.openDialog('poll'), { disabled: ro || design }),
            item('link', tm.link, () => ctl.openDialog('link'), { disabled: ro || !hasSelection }),
          ],
          [item('newSlide', tm.newSlide, () => ctl.addSlide(), { disabled: ro || design })],
          ...(design ? [PLACEHOLDER_TYPES.filter((type) => !['hdr'].includes(type)).map((type) => item(`ph-${type}`, `${tm.placeholder}: ${t.weldslides.placeholderTypes[type]}`, () => ctl.insertPlaceholder(type), { disabled: ro }))] : []),
        ]}
      />
      <TextMenu
        label={tm.slide}
        sections={[
          [
            item('newSlide', tm.newSlide, () => ctl.addSlide(), { disabled: ro || design }),
            item('duplicateSlide', tm.duplicateSlide, () => ctl.duplicateSlides(), { disabled: ro || design }),
            item('deleteSlide', tm.deleteSlide, () => ctl.deleteSlides(), { disabled: ro || design || slides.length <= ctl.selectedSlides.length }),
          ],
          [
            item('hide', current?.hidden ? tm.showSlide : tm.hideSlide, () => ctl.toggleHidden(), { disabled: ro || design }),
            item('layout', tm.changeLayout, () => ctl.openDialog('layouts'), { disabled: ro || design }),
          ],
          [
            item('up', tm.moveUp, () => ctl.moveSlideBy(-1), { disabled: ro || design || index <= 0 }),
            item('down', tm.moveDown, () => ctl.moveSlideBy(1), { disabled: ro || design || index >= slides.length - 1 }),
          ],
          [item('transitions', tm.transitions, () => ctl.setPanel('transitions'), { disabled: design }), item('animations', tm.animations, () => ctl.setPanel('animations'), { disabled: design })],
        ]}
      />
      <TextMenu
        label={tm.format}
        sections={[
          [item('bold', tm.bold, () => ctl.toggleStyle('bold'), { disabled: ro }), item('italic', tm.italic, () => ctl.toggleStyle('italic'), { disabled: ro }), item('underline', tm.underline, () => ctl.toggleStyle('underline'), { disabled: ro })],
          [item('themes', tm.themes, () => ctl.setPanel('themes')), item('formatPanel', tm.formatOptions, () => ctl.setPanel('format'))],
          [
            item('altText', tm.altText, () => ctl.openDialog('altText'), { disabled: ro || !single }),
            ...(single?.type === 'picture'
              ? [
                  item('crop', tm.crop, () => ctl.setCropping(ctl.cropping === single.id ? null : single.id), { disabled: ro, checked: ctl.cropping === single.id }),
                  item('replacePicture', tm.replacePicture, () => actions.replacePicture(single.id), { disabled: ro || !uploadMedia }),
                ]
              : []),
            ...(single?.type === 'chart' ? [item('chartData', t.weldslides.chart.editData, () => ctl.openDialog('chartData'), { disabled: ro })] : []),
          ],
          ...(single?.type === 'table'
            ? [
                [
                  item('rowAbove', t.weldslides.canvasMenu.rowAbove, () => ctl.insertTableRow('above'), { disabled: ro }),
                  item('rowBelow', t.weldslides.canvasMenu.rowBelow, () => ctl.insertTableRow('below'), { disabled: ro }),
                  item('colLeft', t.weldslides.canvasMenu.columnLeft, () => ctl.insertTableCol('left'), { disabled: ro }),
                  item('colRight', t.weldslides.canvasMenu.columnRight, () => ctl.insertTableCol('right'), { disabled: ro }),
                  item('delRow', t.weldslides.canvasMenu.deleteRow, () => ctl.deleteTableDims('row'), { disabled: ro }),
                  item('delCol', t.weldslides.canvasMenu.deleteColumn, () => ctl.deleteTableDims('col'), { disabled: ro }),
                  item('merge', t.weldslides.canvasMenu.mergeCells, () => ctl.mergeTableCells(), { disabled: ro || !ctl.canMergeCells() }),
                  item('split', t.weldslides.canvasMenu.splitCell, () => ctl.splitTableCell(), { disabled: ro || !ctl.canSplitCell() }),
                ],
              ]
            : []),
        ]}
      />
      <TextMenu
        label={tm.arrange}
        sections={[
          [
            item('front', tm.bringToFront, () => ctl.reorder('front'), { disabled: ro || !hasSelection }),
            item('forward', tm.bringForward, () => ctl.reorder('forward'), { disabled: ro || !hasSelection }),
            item('backward', tm.sendBackward, () => ctl.reorder('backward'), { disabled: ro || !hasSelection }),
            item('back', tm.sendToBack, () => ctl.reorder('back'), { disabled: ro || !hasSelection }),
          ],
          [
            item('alignLeft', tm.alignLeft, () => ctl.align('left'), { disabled: ro || !hasSelection }),
            item('alignCenter', tm.alignCenter, () => ctl.align('center'), { disabled: ro || !hasSelection }),
            item('alignRight', tm.alignRight, () => ctl.align('right'), { disabled: ro || !hasSelection }),
            item('alignTop', tm.alignTop, () => ctl.align('top'), { disabled: ro || !hasSelection }),
            item('alignMiddle', tm.alignMiddle, () => ctl.align('middle'), { disabled: ro || !hasSelection }),
            item('alignBottom', tm.alignBottom, () => ctl.align('bottom'), { disabled: ro || !hasSelection }),
          ],
          [item('distributeH', tm.distributeHorizontally, () => ctl.distribute('x'), { disabled: ro || ctl.selected.length < 3 }), item('distributeV', tm.distributeVertically, () => ctl.distribute('y'), { disabled: ro || ctl.selected.length < 3 })],
          [item('group', tm.group, () => ctl.group(), { disabled: ro || !multi }), item('ungroup', tm.ungroup, () => ctl.ungroup(), { disabled: ro || ctl.single?.type !== 'group' })],
        ]}
      />
    </div>
  );
}
