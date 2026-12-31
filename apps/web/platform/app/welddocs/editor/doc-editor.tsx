import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { TooltipGroup } from '@weldsuite/ui/components/tooltip';
import { DocHeader, type DocHost, type DocStatus } from '../doc/doc-chrome';
import { DocRecords } from '../doc/doc-records';
import { SuggestionsPanel } from './comments-panel';
import { DocDialogs } from './dialogs';
import { FindBar } from './find-bar';
import { Menubar } from './menubar';
import type { DocController } from './model/doc-controller';
import { Outline } from './outline';
import { PrintView } from './print-view';
import { Ruler } from './ruler';
import { ModeMenu, Toolbar } from './toolbar';
import { ReturnFocusContext } from './ui';
import { PageView } from './view/page-view';
import { DocScrollContext, type DocScroll } from './view/scroll-context';

/**
 * The document editor: the name with the mode and Share on the right, the
 * toolbar with the menus at its end, the ruler, and the outline on the left
 * and the pages. The word count is under Tools.
 */
export function DocEditor({
  controller,
  name,
  status,
  canRename,
  onRename,
  headerExtra,
  share,
  commentsPanel,
  versionsPanel,
  host,
  into,
}: Readonly<{
  controller: DocController;
  name: string;
  status: DocStatus;
  canRename: boolean;
  onRename: (name: string) => void;
  /** Right side of the header, before the mode menu (peers). */
  headerExtra?: React.ReactNode;
  /** The share button, right of the mode menu. */
  share?: React.ReactNode;
  /** The comment cards beside the pages (a workspace document's; without them only suggestions show). */
  commentsPanel?: React.ReactNode;
  /** The version history panel, shown while the controller has it open. */
  versionsPanel?: React.ReactNode;
  /** The app the document is written in, when that is not WeldDocs. */
  host?: DocHost;
  /**
   * Part of a page that has a header of its own: where on that page the menus and `share` go (null
   * until it is there), and the toolbar when it is wider than the editor (otherwise it stays above the
   * pages). The editor then has no header, and its toolbar is one row.
   */
  into?: { menus: HTMLElement | null; toolbar: HTMLElement | null };
}>) {
  useSyncExternalStore(controller.subscribe, controller.getVersion);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [roomBelow, setRoomBelow] = useState(0);
  const toolbar = <Toolbar controller={controller} oneRow={!!into} />;
  const scroll = useMemo<DocScroll>(() => ({ scrollRef, setRoomBelow }), []);

  return (
    <DocScrollContext.Provider value={scroll}>
      <ReturnFocusContext.Provider value={controller.returnFocus}>
        <TooltipGroup>
          <div className="flex h-full min-h-0 flex-col bg-background">
            {/* The width the header and toolbar lay out by. */}
            <div className="@container/editor shrink-0">
              {into ? (
                into.menus &&
                createPortal(
                  <>
                    <Menubar controller={controller} name={name} />
                    {share}
                  </>,
                  into.menus,
                )
              ) : (
                <DocHeader name={name} canRename={canRename} onRename={onRename} status={status} host={host} menus={<Menubar controller={controller} name={name} />}>
                  {headerExtra}
                  {!controller.forPdf && <ModeMenu controller={controller} />}
                  {share}
                </DocHeader>
              )}
              {into?.toolbar ? createPortal(toolbar, into.toolbar) : toolbar}
            </div>
            {controller.showRuler && !controller.doc.props.pageless && <Ruler controller={controller} scrollRef={scrollRef} />}
            <div className="flex min-h-0 flex-1">
              {controller.showOutline && <Outline controller={controller} />}
              <div className="relative min-w-0 flex-1">
                <div ref={scrollRef} className="absolute inset-0 overflow-auto bg-muted/60">
                  <PageView controller={controller} scrollRef={scrollRef} />
                  {/* The comment cards float on the canvas right of the pages, as in Google Docs. */}
                  {controller.cardsShown() && (commentsPanel ?? <SuggestionsPanel controller={controller} />)}
                  {roomBelow > 0 && <div aria-hidden style={{ height: roomBelow }} />}
                </div>
                {controller.find && <FindBar controller={controller} />}
              </div>
              {controller.showVersions && versionsPanel}
            </div>
          </div>
          <DocDialogs controller={controller} />
          {controller.liveAvailable && <DocRecords controller={controller} />}
          {controller.printing && <PrintView controller={controller} />}
        </TooltipGroup>
      </ReturnFocusContext.Provider>
    </DocScrollContext.Provider>
  );
}
