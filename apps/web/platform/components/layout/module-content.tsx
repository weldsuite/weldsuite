import * as React from 'react';
import { cn } from '@/lib/utils';
import { ObjectPanelHost } from '@/components/object-panel';
import { DrawerHost } from './drawer-host';
import { usePageEntrance } from './use-page-entrance';

interface ModuleContentProps {
  children: React.ReactNode;
  /** Extra classes for the white content card (rarely needed). */
  className?: string;
  /**
   * Optional module-owned side panel(s) rendered as flex siblings between the
   * module content and the object-panel stack — e.g. the WeldCalendar event
   * panel. Each should be a `shrink-0` in-flow column with a `border-l` and no
   * card chrome, so it lays out exactly like the object panel does.
   */
  aside?: React.ReactNode;
}

/**
 * The content row for a module page. Sits BELOW the module's full-width header.
 * The module content, any module-owned aside panel(s) and the object-panel
 * stack sit directly on the shell background — no card, no inset — separated
 * only by the panels' `border-l` divider. Open top-nav drawers attach the same
 * way on the right:
 *
 *   ┌ header (full width, rendered by the module layout) ──────┐
 *   ├──────────────────────────────────────────────────────────┤
 *   │  content (flex-1) │ aside │ panel…     [ drawer ]         │  ← this row
 *   └──────────────────────────────────────────────────────────┘
 *
 * `--background` is remapped to the shell's panel tone for the whole row, so
 * every `bg-background` surface inside pages and panels (sticky headers,
 * lists, fullscreen panels…) matches the background instead of reading as a
 * card. Portaled popovers and dialogs live outside the group and keep the
 * regular colour.
 *
 * Everything is flex — the content shrinks automatically as panels/drawers
 * open. No absolute positioning, no width reservation, no drawer-inset math.
 *
 * Module layouts render `<ModuleContent>{page}</ModuleContent>` in place of the
 * old `<div data-module-content style={{ width }}>` wrapper.
 */
const ON_BACKGROUND_STYLE = {
  '--background': 'var(--shell-panel)',
} as React.CSSProperties;

/**
 * An object panel and a drawer side by side can leave the page a strip too
 * narrow to read: headings on top of each other, buttons cut off.
 *
 * - From `lg`, a page beside an object panel (a `<dialog>`) keeps 320px; the
 *   panel gives up its own width for it, down to 320px.
 * - Below `xl` there is no room for page, panel and drawer together. While both
 *   are open the panel takes the page's place and the page waits behind it at
 *   its full width (its scroll position kept) until one of them closes.
 */
const SHARED_ROOM = {
  panel: cn(
    'lg:[&>dialog]:min-w-80 lg:[&>dialog]:shrink',
    'md:max-xl:group-has-[[data-drawers]>*]/row:[&>dialog]:min-w-0 md:max-xl:group-has-[[data-drawers]>*]/row:[&>dialog]:flex-1',
  ),
  content: cn(
    'lg:group-has-[>dialog]/panels:min-w-80',
    'md:max-xl:group-has-[>dialog]/panels:group-has-[[data-drawers]>*]/row:invisible',
    'md:max-xl:group-has-[>dialog]/panels:group-has-[[data-drawers]>*]/row:absolute',
    'md:max-xl:group-has-[>dialog]/panels:group-has-[[data-drawers]>*]/row:inset-0',
  ),
};

export function ModuleContent({ children, className, aside }: Readonly<ModuleContentProps>) {
  const pageRef = usePageEntrance<HTMLDivElement>();
  return (
    <div className="group/row relative flex min-h-0 flex-1" style={ON_BACKGROUND_STYLE}>
      <div className={cn('group/panels relative flex min-w-0 flex-1', SHARED_ROOM.panel)}>
        <div
          ref={pageRef}
          data-module-content
          className={cn('flex min-w-0 flex-1 flex-col overflow-hidden bg-background', SHARED_ROOM.content, className)}
        >
          {children}
        </div>
        {aside}
        <ObjectPanelHost />
      </div>
      <div data-drawers className="flex shrink-0 empty:hidden">
        <DrawerHost />
      </div>
    </div>
  );
}
