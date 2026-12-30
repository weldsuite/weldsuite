import { useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { focusNextPicker } from '@/components/live-blocks/picker-focus';
import { useLiveBlockTypes } from '@/components/live-blocks/use-live-block-types';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useI18n } from '@/lib/i18n/provider';
import type { DocController } from './model/doc-controller';
import { FIND_SHORTCUT, MOD_LABEL, shortcutLabel, splitShortcut } from './model/keyboard';
import { insertTableAtCaret, tableContext } from './model/table-actions';
import { TableMenuItems } from './table-menu';
import { CloseMenuContext, TablePicker } from './table-picker';
import { PARAGRAPH_STYLES, ZOOMS } from './toolbar';
import { MENU_EDGE_GAP, ReturnFocusContext, useCloseAutoFocus } from './ui';
import { useDocDownload } from '../use-doc-files';

/** File, Edit, View, Insert, Format, Tools and Help, as in Google Docs. */
export function Menubar({ controller, name, onRename }: { controller: DocController; name: string; onRename?: () => void }) {
  useSyncExternalStore(controller.subscribe, controller.getVersion);
  const { t } = useI18n();
  const tm = t.welddocs.menu;
  const te = t.welddocs.editor;
  const ts = t.welddocs.styles;
  const tx = t.welddocs.text;
  const tt = t.welddocs.toolbar;
  const tr = t.welddocs.review;
  const navigate = useNavigate();
  const preview = usePreviewMode();
  const download = useDocDownload();
  const ro = controller.readOnly;
  const inBody = controller.selection.story === 'body';
  const home = preview ? '/preview/welddocs' : '/welddocs';

  const clipboard = async (kind: 'cut' | 'copy' | 'paste' | 'pastePlain') => {
    try {
      if (kind === 'paste' || kind === 'pastePlain') {
        const items = await navigator.clipboard.read();
        let html = '';
        let text = '';
        for (const item of items) {
          if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
          if (item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
        }
        controller.paste({ html, text }, kind === 'pastePlain');
        return;
      }
      const payload = kind === 'cut' ? controller.cut() : controller.copy();
      if (!payload) return;
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/html': new Blob([payload.html], { type: 'text/html' }), 'text/plain': new Blob([payload.text], { type: 'text/plain' }) }),
      ]);
    } catch {
      toast.error(kind.startsWith('paste') ? te.pasteFailed : te.copyFailed);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-0.5 @5xl/editor:flex-nowrap" role="menubar">
      <TopMenu label={tm.file}>
        {!controller.forPdf && <Item onSelect={() => navigate({ to: home }).catch(() => undefined)}>{tm.openHome}</Item>}
        {onRename && !ro && <Item onSelect={onRename}>{tm.rename}</Item>}
        {!controller.forPdf && <DropdownMenuSeparator />}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{tm.download}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <Item onSelect={() => void download(controller.doc, name, 'docx', controller.commentTexts)}>{t.welddocs.download.docx}</Item>
            <Item onSelect={() => void download(controller.doc, name, 'pdf')}>{t.welddocs.download.pdf}</Item>
            <Item onSelect={() => void download(controller.doc, name, 'html')}>{t.welddocs.download.html}</Item>
            <Item onSelect={() => void download(controller.doc, name, 'markdown')}>{t.welddocs.download.markdown}</Item>
            <Item onSelect={() => void download(controller.doc, name, 'text')}>{t.welddocs.download.text}</Item>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        {controller.versionsAvailable && <Item onSelect={() => controller.setShowVersions(true)}>{t.welddocs.versions.title}</Item>}
        <Item disabled={ro} onSelect={() => controller.openDialog('pageSetup')}>{tm.pageSetup}</Item>
        <Item shortcut={`${MOD_LABEL}+P`} onSelect={() => controller.setPrinting(true)}>
          {tm.print}
        </Item>
      </TopMenu>

      <TopMenu label={tm.edit}>
        <Item disabled={ro || !controller.canUndo} shortcut={`${MOD_LABEL}+Z`} onSelect={() => controller.undo()}>
          {tm.undo}
        </Item>
        <Item disabled={ro || !controller.canRedo} shortcut={`${MOD_LABEL}+Y`} onSelect={() => controller.redo()}>
          {tm.redo}
        </Item>
        <DropdownMenuSeparator />
        <Item disabled={ro} shortcut={`${MOD_LABEL}+X`} onSelect={() => void clipboard('cut')}>
          {tm.cut}
        </Item>
        <Item shortcut={`${MOD_LABEL}+C`} onSelect={() => void clipboard('copy')}>
          {tm.copy}
        </Item>
        <Item disabled={ro} shortcut={`${MOD_LABEL}+V`} onSelect={() => void clipboard('paste')}>
          {tm.paste}
        </Item>
        <Item disabled={ro} shortcut={`${MOD_LABEL}+Shift+V`} onSelect={() => void clipboard('pastePlain')}>
          {tm.pastePlain}
        </Item>
        <DropdownMenuSeparator />
        <Item shortcut={`${MOD_LABEL}+A`} onSelect={() => controller.selectAll()}>
          {tm.selectAll}
        </Item>
        <Item shortcut={FIND_SHORTCUT} onSelect={() => controller.openFind()}>
          {tm.findReplace}
        </Item>
      </TopMenu>

      <TopMenu label={tm.view}>
        <Item checked={controller.showRuler} onSelect={() => controller.setView({ showRuler: !controller.showRuler })}>
          {tm.showRuler}
        </Item>
        <Item checked={controller.showOutline} onSelect={() => controller.setView({ showOutline: !controller.showOutline })}>
          {tm.showOutline}
        </Item>
        {!controller.forPdf && (
          <>
            <Item checked={controller.showComments} onSelect={() => controller.setShowComments(!controller.showComments)}>
              {tr.showComments}
            </Item>
            <Item checked={controller.showResolved} disabled={!controller.showComments} onSelect={() => controller.setShowResolved(!controller.showResolved)}>
              {tr.showResolved}
            </Item>
            <Item checked={!!controller.doc.props.pageless} disabled={ro} onSelect={() => controller.setPageless(!controller.doc.props.pageless)}>
              {tm.pageless}
            </Item>
          </>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{tm.zoom}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {ZOOMS.map((z) => (
              <Item key={z} checked={controller.zoom === z} onSelect={() => controller.setZoom(z)}>
                {Math.round(z * 100)}%
              </Item>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </TopMenu>

      {!ro && (
        <TopMenu label={tm.insert}>
          {controller.commentsAvailable && (
            <Item shortcut={`${MOD_LABEL}+Alt+M`} onSelect={() => controller.startComment()}>
              {tr.comment}
            </Item>
          )}
          <Item onSelect={() => controller.openDialog('image')}>{tm.image}</Item>
          {controller.liveAvailable && <Item onSelect={() => controller.openDialog('record')}>{t.welddocs.records.insert}</Item>}
          {controller.liveAvailable && <LiveDataMenu controller={controller} disabled={!inBody} />}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{t.welddocs.table.insert}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <TablePicker onPick={(rows, cols) => insertTableAtCaret(controller, rows, cols)} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <Item shortcut={`${MOD_LABEL}+K`} onSelect={() => controller.openDialog('link')}>
            {tm.link}
          </Item>
          <Item onSelect={() => controller.insertHorizontalRule()}>{tm.horizontalLine}</Item>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{t.welddocs.breaks.title}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <Item shortcut={`${MOD_LABEL}+Enter`} onSelect={() => controller.insertPageBreak()}>
                {t.welddocs.breaks.page}
              </Item>
              <Item disabled={(controller.section.columns ?? 1) < 2} onSelect={() => controller.insertColumnBreak()}>
                {t.welddocs.breaks.column}
              </Item>
              <DropdownMenuSeparator />
              <Item disabled={!inBody} onSelect={() => controller.insertSectionBreak('nextPage')}>
                {t.welddocs.breaks.sectionNext}
              </Item>
              <Item disabled={!inBody} onSelect={() => controller.insertSectionBreak('continuous')}>
                {t.welddocs.breaks.sectionContinuous}
              </Item>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <Item disabled={!inBody} onSelect={() => controller.insertFootnote()}>
            {tm.footnote}
          </Item>
          <Item disabled={!inBody} onSelect={() => controller.insertToc(t.welddocs.toc.empty)}>
            {t.welddocs.toc.insert}
          </Item>
          {controller.hasToc && <Item onSelect={() => controller.updateTocs(t.welddocs.toc.empty)}>{t.welddocs.toc.update}</Item>}
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{tm.headersFooters}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <Item disabled={!!controller.doc.props.pageless} onSelect={() => controller.editHeader('header', controller.caretPage())}>
                {tm.header}
              </Item>
              <Item disabled={!!controller.doc.props.pageless} onSelect={() => controller.editHeader('footer', controller.caretPage())}>
                {tm.footer}
              </Item>
              <DropdownMenuSeparator />
              <Item checked={!!controller.section.titlePage} onSelect={() => controller.setSection({ titlePage: !controller.section.titlePage })}>
                {tm.differentFirstPage}
              </Item>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <Item onSelect={() => controller.insertPageNumber('page')}>{tm.pageNumber}</Item>
          <Item onSelect={() => controller.insertPageNumber('pages')}>{tm.pageCount}</Item>
          <Item onSelect={() => controller.insertDate()}>{tm.date}</Item>
        </TopMenu>
      )}

      {!ro && (
        <TopMenu label={tm.format}>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{tm.text}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <Item checked={controller.isActive('bold')} shortcut={`${MOD_LABEL}+B`} onSelect={() => controller.toggle('bold')}>
                {tx.bold}
              </Item>
              <Item checked={controller.isActive('italic')} shortcut={`${MOD_LABEL}+I`} onSelect={() => controller.toggle('italic')}>
                {tx.italic}
              </Item>
              <Item checked={controller.isActive('underline')} shortcut={`${MOD_LABEL}+U`} onSelect={() => controller.toggle('underline')}>
                {tx.underline}
              </Item>
              <Item checked={controller.isActive('strike')} shortcut="Alt+Shift+5" onSelect={() => controller.toggle('strike')}>
                {tx.strikethrough}
              </Item>
              <Item checked={controller.textStyle().script === 'super'} shortcut={`${MOD_LABEL}+.`} onSelect={() => controller.toggleScript('super')}>
                {tx.superscript}
              </Item>
              <Item checked={controller.textStyle().script === 'sub'} shortcut={`${MOD_LABEL}+,`} onSelect={() => controller.toggleScript('sub')}>
                {tx.subscript}
              </Item>
              <Item checked={controller.isActive('smallCaps')} onSelect={() => controller.setTextStyle({ smallCaps: controller.isActive('smallCaps') ? null : true })}>
                {tx.smallCaps}
              </Item>
              <Item checked={controller.isActive('allCaps')} onSelect={() => controller.setTextStyle({ allCaps: controller.isActive('allCaps') ? null : true })}>
                {tx.allCaps}
              </Item>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{tm.paragraphStyles}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {PARAGRAPH_STYLES.map((id) => (
                <Item key={id} checked={controller.paragraphStyle() === id} shortcut={styleShortcut(id)} onSelect={() => controller.setParagraphStyle(id)}>
                  {ts[id]}
                </Item>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{tm.alignIndent}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <Item onSelect={() => controller.setParagraph({ align: null })}>{tt.alignLeft}</Item>
              <Item onSelect={() => controller.setParagraph({ align: 'center' })}>{tt.alignCenter}</Item>
              <Item onSelect={() => controller.setParagraph({ align: 'right' })}>{tt.alignRight}</Item>
              <Item onSelect={() => controller.setParagraph({ align: 'justify' })}>{tt.justify}</Item>
              <DropdownMenuSeparator />
              <Item onSelect={() => controller.indent(1)}>{tt.increaseIndent}</Item>
              <Item onSelect={() => controller.indent(-1)}>{tt.decreaseIndent}</Item>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{tm.bulletsNumbering}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <Item onSelect={() => controller.toggleList('bullet')}>{tt.bulleted}</Item>
              <Item onSelect={() => controller.toggleList('numbered')}>{tt.numbered}</Item>
              <Item onSelect={() => controller.toggleList('check')}>{tt.checklist}</Item>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {tableContext(controller) && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{t.welddocs.table.insert}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <TableMenuItems controller={controller} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuSeparator />
          <Item shortcut={`${MOD_LABEL}+\\`} onSelect={() => controller.clearFormatting()}>
            {tm.clearFormatting}
          </Item>
        </TopMenu>
      )}

      <TopMenu label={tm.tools}>
        <Item shortcut={`${MOD_LABEL}+Shift+C`} onSelect={() => controller.openDialog('wordCount')}>
          {tm.wordCount}
        </Item>
        {!ro && controller.hasSuggestions && (
          <>
            <DropdownMenuSeparator />
            <Item onSelect={() => controller.resolveAllSuggestions(true)}>{tr.acceptAll}</Item>
            <Item onSelect={() => controller.resolveAllSuggestions(false)}>{tr.rejectAll}</Item>
          </>
        )}
      </TopMenu>

      <TopMenu label={tm.help}>
        <Item shortcut={`${MOD_LABEL}+/`} onSelect={() => controller.openDialog('shortcuts')}>
          {tm.shortcuts}
        </Item>
      </TopMenu>
    </div>
  );
}

/** Ctrl+Alt+0 for normal text, Ctrl+Alt+1…6 for the headings. */
function styleShortcut(id: string): string | undefined {
  if (id === 'normal') return `${MOD_LABEL}+Alt+0`;
  if (id.startsWith('heading')) return `${MOD_LABEL}+Alt+${id.slice(7)}`;
  return undefined;
}

function TopMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const onCloseAutoFocus = useCloseAutoFocus();
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="px-2 font-normal @5xl/editor:px-2.5 data-[state=open]:bg-accent dark:data-[state=open]:bg-accent/50" onMouseDown={(e) => e.preventDefault()}>
          {label}
        </Button>
      </DropdownMenuTrigger>
      {/* The menus sit on the right of the header: each opens under its own
          button, running leftwards, and keeps clear of the window's edge. */}
      <DropdownMenuContent align="start" collisionPadding={MENU_EDGE_GAP} className="min-w-60" onCloseAutoFocus={onCloseAutoFocus}>
        <CloseMenuContext.Provider value={() => setOpen(false)}>{children}</CloseMenuContext.Provider>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The live blocks this person may insert: a list, a chart or a table that stays up to date in the document. */
function LiveDataMenu({ controller, disabled }: Readonly<{ controller: DocController; disabled: boolean }>) {
  const { t } = useI18n();
  const types = useLiveBlockTypes(!controller.readOnly);
  if (!types.length) return null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={disabled}>{t.welddocs.live.insert}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {types.map((type) => (
          <DropdownMenuItem
            key={type}
            onSelect={() => {
              // The new block asks for its source at once, so the text does not take the focus back.
              focusNextPicker();
              controller.insertLive(type);
            }}
          >
            {t.liveBlocks.types[type]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** A menu command; one that is on or off (`checked` set) is a checkbox item. */
function Item({
  children,
  onSelect,
  shortcut,
  checked,
  disabled,
}: {
  children: ReactNode;
  onSelect: () => void;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
}) {
  // A label that carries its shortcut in brackets (the toolbar's "Left align
  // (Ctrl+Shift+L)") shows it at the right, like every other command here.
  const split = typeof children === 'string' && !shortcut ? splitShortcut(children) : null;
  const keys = shortcut ?? split?.shortcut;
  const returnFocus = useContext(ReturnFocusContext);
  const select = () => {
    onSelect();
    returnFocus();
  };
  const content = (
    <>
      {split ? split.name : children}
      {keys && <DropdownMenuShortcut>{shortcutLabel(keys)}</DropdownMenuShortcut>}
    </>
  );
  if (checked === undefined) {
    return (
      <DropdownMenuItem onSelect={select} disabled={disabled}>
        {content}
      </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuCheckboxItem checked={checked} onSelect={select} disabled={disabled}>
      {content}
    </DropdownMenuCheckboxItem>
  );
}
