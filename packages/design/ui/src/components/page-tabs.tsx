import React from 'react';
import { Check } from 'lucide-react';
import { GlideIndicator } from '@weldsuite/ui/components/glide-indicator';
import { cn } from '@weldsuite/ui/lib/utils';
import { fillTemplate, formatNumber } from '@weldsuite/ui/lib/ui-text';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';

export interface PageTab {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  count?: number;
  href?: string;
}

export interface PageTabsProps {
  tabs: PageTab[];
  activeTab: string;
  onTabChange?: (tabId: string) => void;
  /**
   * Component used to render tabs that have an `href`. Defaults to a plain
   * anchor (`'a'`). Pass a router-aware link (e.g. TanStack Router's `Link`)
   * to get client-side navigation. The component receives `href`, `className`
   * and `children`.
   */
  linkComponent?: React.ElementType;
  renderTabWrapper?: (
    tab: PageTab,
    index: number,
    tabElement: React.ReactNode,
  ) => React.ReactNode;
  className?: string;
  innerClassName?: string;
  children?: React.ReactNode;
  /**
   * How to handle tabs that don't fit the available width.
   * - `scroll` (default): horizontal scroll, original behaviour.
   * - `dropdown`: Attio-style — tabs that don't fit collapse into a
   *   "+N more" dropdown at the end of the row. When the active tab
   *   overflows, the trigger shows its icon + label (and "+M" for the rest)
   *   in the selected style instead of "+N more".
   *   A custom `renderTabWrapper` wraps the visible tabs only; tabs that
   *   collapse into the dropdown are plain menu items.
   */
  overflow?: 'scroll' | 'dropdown';
  /**
   * `header` makes the row 53px high, like the header rows above and beside
   * it, with the labels in the middle. It sets the row's vertical padding, so
   * pass only the horizontal one in `innerClassName`.
   */
  size?: 'default' | 'header';
}

const GAP_PX = 8; // matches `gap-2`

function TabInner({
  tab,
  isActive,
  isFirst,
}: Readonly<{
  tab: PageTab;
  isActive: boolean;
  isFirst: boolean;
}>) {
  const Icon = tab.icon;
  return (
    <>
      <span
        className={cn(
          'flex items-center gap-2 text-sm font-medium transition-colors px-2 py-1',
          // Inside the label: the scrolling row cuts off what sticks out of a tab.
          'rounded-md group-focus-visible/tab:ring-2 group-focus-visible/tab:ring-inset group-focus-visible/tab:ring-ring',
          isFirst && '-ml-2',
          isActive
            ? 'text-foreground'
            : 'text-muted-foreground hover:text-foreground group-data-[state=open]/tab:text-foreground',
        )}
      >
        {Icon && <Icon className="h-4 w-4" />}
        {tab.label}
        {tab.count !== undefined && tab.count > 0 && (
          <span className="text-[10px] font-mono text-muted-foreground bg-muted border border-border min-w-[15px] h-[15px] flex items-center justify-center rounded-[5px] px-1">
            <span className="translate-y-[1px]">{tab.count}</span>
          </span>
        )}
      </span>
      {!isActive && (
        <span
          className={cn(
            'absolute -bottom-px h-[2px] bg-muted-foreground/40 opacity-0 group-hover/tab:opacity-100 group-data-[state=open]/tab:opacity-100 transition-opacity z-20',
            isFirst ? 'left-0 right-2' : 'left-2 right-2',
          )}
        />
      )}
      {isActive && (
        <GlideIndicator
          className={cn(
            'absolute -bottom-px h-[2px] bg-foreground z-20 forced-colors:bg-[CanvasText]',
            isFirst ? 'left-0 right-2' : 'left-2 right-2',
          )}
        />
      )}
    </>
  );
}

function TabButton({
  tab,
  isActive,
  isFirst,
  onTabChange,
  linkComponent,
}: Readonly<{
  tab: PageTab;
  isActive: boolean;
  isFirst: boolean;
  onTabChange?: (tabId: string) => void;
  linkComponent?: React.ElementType;
}>) {
  if (tab.href) {
    const LinkComponent = linkComponent ?? 'a';
    return (
      <LinkComponent
        href={tab.href}
        className="group/tab relative pb-2 group-data-[size=header]/page-tabs:pb-3 flex items-center flex-shrink-0 outline-none"
      >
        <TabInner tab={tab} isActive={isActive} isFirst={isFirst} />
      </LinkComponent>
    );
  }
  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      onClick={() => onTabChange?.(tab.id)}
      className="group/tab relative pb-2 group-data-[size=header]/page-tabs:pb-3 flex items-center flex-shrink-0 outline-none"
    >
      <TabInner tab={tab} isActive={isActive} isFirst={isFirst} />
    </button>
  );
}

function range(start: number, end: number): number[] {
  const out: number[] = [];
  for (let i = start; i < end; i++) out.push(i);
  return out;
}

/**
 * Attio-style overflow: render as many tabs as fit, collapse the rest into a
 * "+N more" dropdown. Widths are measured from a hidden mirror layer so the
 * computation stays accurate as labels / counts / container width change.
 */
function OverflowTabs({
  tabs,
  activeTab,
  onTabChange,
  linkComponent,
  renderTabWrapper,
  innerClassName,
  children,
}: Readonly<Pick<
  PageTabsProps,
  | 'tabs'
  | 'activeTab'
  | 'onTabChange'
  | 'linkComponent'
  | 'renderTabWrapper'
  | 'innerClassName'
  | 'children'
>>) {
  const { pageTabs: labels, locale } = useUiLabels();
  const rowRef = React.useRef<HTMLDivElement>(null);
  const measureRef = React.useRef<HTMLDivElement>(null);
  const moreRef = React.useRef<HTMLDivElement>(null);
  const moreActiveRef = React.useRef<HTMLDivElement>(null);
  const tabRefs = React.useRef<(HTMLDivElement | null)[]>([]);
  const listRef = React.useRef<HTMLDivElement>(null);

  const [rowWidth, setRowWidth] = React.useState(0);
  // Width taken by the trailing `children` (add-page / toolbar buttons). The
  // tabs must leave room for them, or the row overflows.
  const [trailingWidth, setTrailingWidth] = React.useState(0);
  const available = Math.max(0, rowWidth - trailingWidth);
  const [widths, setWidths] = React.useState<number[]>([]);
  // The plain "+N more" trigger, and the trigger naming the active tab (used
  // only when the active tab itself lands in the overflow).
  const [moreWidth, setMoreWidth] = React.useState(0);
  const [moreActiveWidth, setMoreActiveWidth] = React.useState(0);

  // Track the row's content width (excludes padding via contentRect).
  React.useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      setRowWidth(w);
    });
    ro.observe(el);
    setRowWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Everything in the row except the tab list is a trailing child; sum their
  // widths so the tabs can leave room for them.
  React.useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const measure = () => {
      let total = 0;
      for (const child of Array.from(row.children)) {
        if (child === listRef.current || !(child instanceof HTMLElement)) continue;
        // offsetWidth only: `ml-auto` margins resolve to the free space, not a size.
        total += child.offsetWidth;
      }
      setTrailingWidth(total);
    };
    const ro = new ResizeObserver(measure);
    for (const child of Array.from(row.children)) {
      if (child !== listRef.current) ro.observe(child);
    }
    measure();
    return () => ro.disconnect();
  }, [children]);

  // Measure each tab + the "more" button from the hidden mirror.
  React.useLayoutEffect(() => {
    tabRefs.current.length = tabs.length;
    const next = tabs.map((_, i) => tabRefs.current[i]?.offsetWidth ?? 0);
    setWidths(next);
    setMoreWidth(moreRef.current?.offsetWidth ?? 0);
    setMoreActiveWidth(moreActiveRef.current?.offsetWidth ?? 0);
    // The "+N more" text changes width with the language.
  }, [tabs, activeTab, labels.moreCount, locale]);

  const { visibleIndices, overflowIndices } = React.useMemo(() => {
    const n = tabs.length;
    const measured = widths.length === n && available > 0 && widths.every((w) => w > 0);
    if (!measured) {
      return { visibleIndices: tabs.map((_, i) => i), overflowIndices: [] as number[] };
    }

    const total = widths.reduce((sum, w, i) => sum + w + (i > 0 ? GAP_PX : 0), 0);
    if (total <= available) {
      return { visibleIndices: tabs.map((_, i) => i), overflowIndices: [] as number[] };
    }

    /** How many leading tabs fit next to a trigger of `triggerWidth`. */
    const fitBeside = (triggerWidth: number) => {
      const budget = available - triggerWidth - GAP_PX;
      let used = 0;
      let count = 0;
      for (let i = 0; i < n; i++) {
        const need = (widths[i] ?? 0) + (count > 0 ? GAP_PX : 0);
        if (used + need > budget) break;
        used += need;
        count++;
      }
      return count;
    };

    // Room for the plain "+N more" trigger. Only when the active tab overflows
    // does the trigger name it, so only then reserve that wider label; reserving
    // it always left a 400px panel with a single tab (WeldHR employee panel).
    let fit = fitBeside(moreWidth);
    const activeIndex = tabs.findIndex((t) => t.id === activeTab);
    if (activeIndex >= fit) fit = fitBeside(Math.max(moreWidth, moreActiveWidth));

    // Keep the natural prefix visible; the rest collapse into "+N more". When
    // the active tab is one of the overflowed tabs we don't pull it forward —
    // instead the "+N more" trigger itself renders selected (see below).
    return {
      visibleIndices: range(0, fit),
      overflowIndices: range(fit, n),
    };
  }, [tabs, activeTab, widths, available, moreWidth, moreActiveWidth]);

  const hasOverflow = overflowIndices.length > 0;
  const overflowActive = overflowIndices.some((i) => tabs[i]?.id === activeTab);
  // When the active tab lives in the overflow menu, the trigger names it (and
  // shows how many other tabs remain) instead of an anonymous "+N more".
  const activeOverflowTab = overflowActive ? tabs.find((t) => t.id === activeTab) : undefined;
  const ActiveOverflowIcon = activeOverflowTab?.icon;
  // The active tab as the trigger would name it, measured by the hidden mirror.
  const triggerTab = tabs.find((t) => t.id === activeTab);
  const TriggerIcon = triggerTab?.icon;

  return (
    <div className="relative w-full min-w-0">
      <div ref={rowRef} className={cn('flex items-center w-full min-w-0 group-data-[size=header]/page-tabs:pt-3 group-data-[size=header]/page-tabs:pb-px', innerClassName)}>
        <div ref={listRef} role="tablist" data-glide className="flex items-center gap-2 min-w-0">
          {visibleIndices.map((tabIndex, pos) => {
            const tab = tabs[tabIndex];
            if (!tab) return null;
            const tabElement = (
              <TabButton
                key={tab.id}
                tab={tab}
                isActive={activeTab === tab.id}
                isFirst={pos === 0}
                onTabChange={onTabChange}
                linkComponent={linkComponent}
              />
            );
            return renderTabWrapper ? (
              <React.Fragment key={tab.id}>{renderTabWrapper(tab, tabIndex, tabElement)}</React.Fragment>
            ) : (
              tabElement
            );
          })}

          {hasOverflow && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="group/tab relative pb-2 group-data-[size=header]/page-tabs:pb-3 flex items-center flex-shrink-0"
                  aria-label={labels.moreTabs}
                >
                  <span
                    className={cn(
                      'flex items-center gap-1 text-sm font-medium transition-colors px-2 py-1 whitespace-nowrap',
                      overflowActive
                        ? 'text-foreground'
                        : 'text-muted-foreground hover:text-foreground group-data-[state=open]/tab:text-foreground',
                    )}
                  >
                    {activeOverflowTab ? (
                      <>
                        {ActiveOverflowIcon && <ActiveOverflowIcon className="h-4 w-4 mr-1" />}
                        <span className="truncate max-w-[8rem]">{activeOverflowTab.label}</span>
                        <span className="text-xs text-muted-foreground font-normal ml-0.5">
                          +{overflowIndices.length - 1}
                        </span>
                      </>
                    ) : (
                      <>{fillTemplate(labels.moreCount, { count: formatNumber(locale, overflowIndices.length) })}</>
                    )}
                  </span>
                  {overflowActive ? (
                    <GlideIndicator className="absolute -bottom-px h-[2px] bg-foreground left-2 right-2 z-20 forced-colors:bg-[CanvasText]" />
                  ) : (
                    <span className="absolute -bottom-px h-[2px] bg-muted-foreground/40 opacity-0 group-hover/tab:opacity-100 group-data-[state=open]/tab:opacity-100 transition-opacity left-2 right-2 z-20" />
                  )}
                </button>
              </DropdownMenuTrigger>
              {/* Stock shadcn menu: default width and item layout; the open tab
                  is marked with a trailing check. */}
              <DropdownMenuContent align="end">
                {overflowIndices.map((tabIndex) => {
                  const tab = tabs[tabIndex];
                  if (!tab) return null;
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;

                  const itemContent = (
                    <>
                      {Icon && <Icon />}
                      <span className="truncate">{tab.label}</span>
                      {tab.count !== undefined && tab.count > 0 && (
                        <span className="text-[10px] font-mono text-muted-foreground bg-muted border border-border min-w-[15px] h-[15px] flex items-center justify-center rounded-[5px] px-1">
                          {tab.count}
                        </span>
                      )}
                      {isActive && <Check className="ml-auto" />}
                    </>
                  );

                  // Mirror the visible-tab behaviour: href tabs navigate via the
                  // provided link component, otherwise fall back to onTabChange.
                  if (tab.href) {
                    const LinkComponent = linkComponent ?? 'a';
                    return (
                      <DropdownMenuItem key={tab.id} asChild>
                        <LinkComponent href={tab.href}>
                          {itemContent}
                        </LinkComponent>
                      </DropdownMenuItem>
                    );
                  }

                  return (
                    <DropdownMenuItem key={tab.id} onClick={() => onTabChange?.(tab.id)}>
                      {itemContent}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {children}
      </div>

      {/* Hidden mirror used purely for width measurement. It lays every tab out
          in one unwrapped row, which is far wider than the visible row, so it
          sits in a zero-height clip box: otherwise its width becomes scrollable
          overflow of every ancestor, and an `overflow: hidden` ancestor can
          still be scrolled programmatically (focus, scrollIntoView), which
          slid a whole object panel sideways. Clipping does not change the
          measured `offsetWidth`s. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0 overflow-hidden">
        <div
          ref={measureRef}
          className="absolute left-0 top-0 flex items-center gap-2 opacity-0 pointer-events-none -z-10"
        >
          {tabs.map((tab, i) => (
            <div
              key={tab.id}
              ref={(node) => {
                tabRefs.current[i] = node;
              }}
              className="group/tab relative pb-2 flex items-center flex-shrink-0"
            >
              <TabInner tab={tab} isActive={false} isFirst={i === 0} />
            </div>
          ))}
          <div ref={moreRef} className="group/tab relative pb-2 flex items-center flex-shrink-0">
            <span className="flex items-center gap-1 text-sm font-medium px-2 py-1 whitespace-nowrap">
              {fillTemplate(labels.moreCount, { count: formatNumber(locale, 88) })}
            </span>
          </div>
          <div ref={moreActiveRef} className="group/tab relative pb-2 flex items-center flex-shrink-0">
            <span className="flex items-center gap-1 text-sm font-medium px-2 py-1 whitespace-nowrap">
              {TriggerIcon && <TriggerIcon className="h-4 w-4 mr-1" />}
              <span className="truncate max-w-[8rem]">{triggerTab?.label}</span>
              <span className="text-xs font-normal ml-0.5">+88</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PageTabs({
  tabs,
  activeTab,
  onTabChange,
  linkComponent,
  renderTabWrapper,
  className,
  innerClassName,
  children,
  overflow = 'scroll',
  size = 'default',
}: Readonly<PageTabsProps>) {
  // Dropdown overflow mode (Attio-style "+N more"). A custom tab wrapper
  // (context menu, drag handle, …) is applied to the tabs that stay visible.
  if (overflow === 'dropdown') {
    return (
      <div data-size={size} className={cn('group/page-tabs relative', className)}>
        <div className="absolute left-0 right-0 bottom-0 h-px bg-border pointer-events-none" />
        <OverflowTabs
          tabs={tabs}
          activeTab={activeTab}
          onTabChange={onTabChange}
          linkComponent={linkComponent}
          renderTabWrapper={renderTabWrapper}
          innerClassName={innerClassName}
        >
          {children}
        </OverflowTabs>
      </div>
    );
  }

  return (
    <div data-size={size} className={cn('group/page-tabs relative', className)}>
      {/* Bottom border line rendered as an absolute sibling so the active/hover
          underlines can overlap it without being clipped by the scroll container. */}
      <div className="absolute left-0 right-0 bottom-0 h-px bg-border pointer-events-none" />
      <div
        className={cn(
          'flex items-center overflow-x-auto pb-px group-data-[size=header]/page-tabs:pt-3 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]',
          innerClassName,
        )}
      >
        <div role="tablist" data-glide className="flex items-center gap-2">
          {tabs.map((tab, index) => {
            const isActive = activeTab === tab.id;
            const isFirst = index === 0;

            const tabElement = (
              <TabButton
                key={tab.id}
                tab={tab}
                isActive={isActive}
                isFirst={isFirst}
                onTabChange={onTabChange}
                linkComponent={linkComponent}
              />
            );

            if (renderTabWrapper) {
              return (
                <React.Fragment key={tab.id}>
                  {renderTabWrapper(tab, index, tabElement)}
                </React.Fragment>
              );
            }

            return tabElement;
          })}
        </div>
        {children}
      </div>
    </div>
  );
}
