import { useSyncExternalStore, type ReactNode } from 'react';
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@weldsuite/ui/components/context-menu';
import { useI18n } from '@/lib/i18n/provider';
import { MOD_LABEL, shortcutLabel } from '@/app/welddocs/editor/model/keyboard';
import { pasteIntoText, pasteRemembered, pasteText } from './model/clipboard';
import type { SlidesController } from './model/slides-controller';

/** What the right-click menu asks of the editor around it. */
export interface CanvasMenuActions {
  /** Opens the file picker to put another image in a picture's place. */
  replacePicture(id: string): void;
}

function Item({ onSelect, disabled, children, shortcut }: { onSelect: () => void; disabled?: boolean; children: ReactNode; shortcut?: string }) {
  return (
    <ContextMenuItem disabled={disabled} onSelect={onSelect}>
      {children}
      {shortcut && <ContextMenuShortcut>{shortcutLabel(shortcut)}</ContextMenuShortcut>}
    </ContextMenuItem>
  );
}

/**
 * The right-click menu on the slide: clipboard, arranging, grouping, link,
 * alternative text and animation of the selection; the table commands on a
 * table, crop and replace on a picture, the data on a chart. Its content is
 * read when it opens, from what is selected then.
 */
export function CanvasContextMenu({ controller: ctl, actions }: { controller: SlidesController; actions: CanvasMenuActions }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t } = useI18n();
  const tm = t.weldslides.menu;
  const tc = t.weldslides.canvasMenu;
  const ro = ctl.readOnly;
  const els = ctl.selectedElements();
  const hasSelection = els.length > 0;
  const single = ctl.single;
  const table = single?.type === 'table' ? single : undefined;
  const picture = single?.type === 'picture' ? single : undefined;
  const chart = single?.type === 'chart' ? single : undefined;
  const design = ctl.masterMode;

  const clipboard = (command: 'copy' | 'cut') => {
    // Fires the clipboard event on the slide's text input, which the canvas handles.
    ctl.returnFocus();
    document.execCommand(command);
  };
  const paste = () => {
    ctl.returnFocus();
    if (!ctl.editing && pasteRemembered(ctl)) return;
    void navigator.clipboard?.readText().then((text) => {
      if (!text) return;
      if (ctl.editing) pasteIntoText(ctl, text);
      else pasteText(ctl, text);
    });
  };

  return (
    <ContextMenuContent
      className="min-w-56"
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        ctl.returnFocus();
      }}
    >
      <Item disabled={ro || !hasSelection} onSelect={() => clipboard('cut')} shortcut={`${MOD_LABEL}+X`}>
        {tm.cut}
      </Item>
      <Item disabled={!hasSelection} onSelect={() => clipboard('copy')} shortcut={`${MOD_LABEL}+C`}>
        {tm.copy}
      </Item>
      <Item disabled={ro} onSelect={paste} shortcut={`${MOD_LABEL}+V`}>
        {tm.paste}
      </Item>
      <Item disabled={ro || !hasSelection} onSelect={() => ctl.duplicateSelected()} shortcut={`${MOD_LABEL}+D`}>
        {tm.duplicate}
      </Item>
      <Item disabled={ro || !hasSelection} onSelect={() => ctl.deleteSelected()} shortcut="Delete">
        {tm.delete}
      </Item>

      {hasSelection && !ro && (
        <>
          <ContextMenuSeparator />
          <ContextMenuSub>
            <ContextMenuSubTrigger>{tm.arrange}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-48">
              <Item onSelect={() => ctl.reorder('front')} shortcut={`${MOD_LABEL}+Shift+]`}>
                {tm.bringToFront}
              </Item>
              <Item onSelect={() => ctl.reorder('forward')} shortcut={`${MOD_LABEL}+]`}>
                {tm.bringForward}
              </Item>
              <Item onSelect={() => ctl.reorder('backward')} shortcut={`${MOD_LABEL}+[`}>
                {tm.sendBackward}
              </Item>
              <Item onSelect={() => ctl.reorder('back')} shortcut={`${MOD_LABEL}+Shift+[`}>
                {tm.sendToBack}
              </Item>
            </ContextMenuSubContent>
          </ContextMenuSub>
          {els.length > 1 && (
            <Item onSelect={() => ctl.group()} shortcut={`${MOD_LABEL}+G`}>
              {tm.group}
            </Item>
          )}
          {single?.type === 'group' && (
            <Item onSelect={() => ctl.ungroup()} shortcut={`${MOD_LABEL}+Shift+G`}>
              {tm.ungroup}
            </Item>
          )}
        </>
      )}

      {single && !ro && (
        <>
          <ContextMenuSeparator />
          <Item onSelect={() => ctl.openDialog('link')} shortcut={`${MOD_LABEL}+K`}>
            {single.link ? tc.editLink : tm.link}
          </Item>
          {single.link && <Item onSelect={() => ctl.setLink(null)}>{tc.removeLink}</Item>}
          <Item onSelect={() => ctl.openDialog('altText')}>{tc.altText}</Item>
          {!design && <Item onSelect={() => ctl.showPanel('animations')}>{tc.animate}</Item>}
        </>
      )}

      {picture && !ro && (
        <>
          <ContextMenuSeparator />
          <Item onSelect={() => ctl.setCropping(ctl.cropping === picture.id ? null : picture.id)}>{ctl.cropping === picture.id ? tc.doneCropping : tc.crop}</Item>
          {picture.crop && <Item onSelect={() => ctl.resetCrop(picture.id)}>{tc.resetCrop}</Item>}
          <Item onSelect={() => actions.replacePicture(picture.id)}>{tc.replacePicture}</Item>
        </>
      )}

      {chart && !ro && (
        <>
          <ContextMenuSeparator />
          <Item onSelect={() => ctl.openDialog('chartData')}>{tc.editChartData}</Item>
        </>
      )}

      {table && !ro && (
        <>
          <ContextMenuSeparator />
          <Item onSelect={() => ctl.insertTableRow('above')}>{tc.rowAbove}</Item>
          <Item onSelect={() => ctl.insertTableRow('below')}>{tc.rowBelow}</Item>
          <Item onSelect={() => ctl.insertTableCol('left')}>{tc.columnLeft}</Item>
          <Item onSelect={() => ctl.insertTableCol('right')}>{tc.columnRight}</Item>
          <Item onSelect={() => ctl.deleteTableDims('row')}>{tc.deleteRow}</Item>
          <Item onSelect={() => ctl.deleteTableDims('col')}>{tc.deleteColumn}</Item>
          <Item disabled={!ctl.canMergeCells()} onSelect={() => ctl.mergeTableCells()}>
            {tc.mergeCells}
          </Item>
          <Item disabled={!ctl.canSplitCell()} onSelect={() => ctl.splitTableCell()}>
            {tc.splitCell}
          </Item>
        </>
      )}
    </ContextMenuContent>
  );
}
