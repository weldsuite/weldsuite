"use client";

import * as React from "react";
import {
  X,
  ChevronLeft,
  ChevronUp,
  ChevronDown,
  Maximize,
  Minimize,
  PanelLeftOpen,
  PanelRightOpen,
} from "lucide-react";

import { cn } from "../lib/utils";
import { MOTION_EASE, motionDisabled } from "../lib/motion";
import { useUiLabels } from "../providers/ui-labels-provider";
import { Button } from "./button";

export type EntityDetailMode = "panel" | "fullscreen";

/**
 * Previous / next record in the list the view was opened from. A missing
 * handler disables its arrow (start or end of the list).
 */
export interface EntityDetailNavigation {
  onPrevious?: () => void;
  onNext?: () => void;
  /** Accessible names. Default to English. */
  previousLabel?: string;
  nextLabel?: string;
  /** Keyboard shortcuts, shown in the tooltip and as `aria-keyshortcuts`. */
  previousShortcut?: string;
  nextShortcut?: string;
}

export interface EntityDetailViewProps {
  /**
   * Visual mode. When omitted, the shell starts in `defaultMode` and tracks
   * the mode internally — clicking the expand button toggles between
   * `panel` and `fullscreen`. When provided, the shell is controlled and the
   * caller is responsible for changing it (typically inside `onToggleExpand`).
   */
  mode?: EntityDetailMode;
  defaultMode?: EntityDetailMode;

  // Panel-mode controls (ignored in fullscreen)
  isOpen?: boolean;
  onClose?: () => void;
  onBack?: () => void;
  /**
   * Where the back button sits: `inline`, before the avatar (the default), or
   * `above`, on a row of its own over the avatar and title — for a narrow
   * host such as the WeldPass extension's popup.
   */
  backPlacement?: "inline" | "above";
  /**
   * With `backPlacement="above"`: buttons at the right end of the back row,
   * above the header's own actions (e.g. an "open in a new tab" icon over a
   * primary action). Ignored otherwise.
   */
  backRowActions?: React.ReactNode;
  width?: number | string;
  /** Distance from viewport top (panel mode, and fullscreen-overlay mode). */
  topOffset?: number | string;
  /** Distance from viewport left in fullscreen-overlay mode (default `64px` = platform sidebar). */
  leftOffset?: number | string;
  zIndex?: number;

  // Header slots
  title?: React.ReactNode;
  /**
   * Let the title wrap onto as many lines as it needs, growing the header row
   * instead of clamping to one line with an ellipsis. Set this whenever the
   * title slot renders its own multi-line content (e.g. the task panel's
   * `contentEditable` title) — the default single-line clamp is an
   * `overflow: hidden` box, which turns such a title into its own scroll
   * region rather than letting it wrap.
   */
  titleWrap?: boolean;
  avatar?: React.ReactNode;
  /** Domain-specific buttons rendered before the shell's expand + close controls. */
  actions?: React.ReactNode;

  /**
   * Optional content rendered directly under the header row and above the
   * tab strip. Use this for short, entity-level bars that belong above the
   * tabs — e.g. an invoice's action bar, a deal's pipeline-stage chips.
   * Renders flush with the body's left edge. It does NOT scroll: content that
   * can grow (a description, notes) belongs in `children`, or a tall one
   * leaves the body below it no room and unreachable.
   */
  subheader?: React.ReactNode;

  /**
   * Expand-button behaviour. If `onToggleExpand` is omitted, the shell flips
   * its own `mode` between panel ↔ fullscreen so the button works out of the
   * box. Pass a callback to take over (e.g. to navigate to a full route).
   * Set `showExpandButton={false}` to hide the button entirely.
   */
  onToggleExpand?: () => void;
  showExpandButton?: boolean;
  showCloseButton?: boolean;

  /**
   * Up / down arrows before the expand button that step to the previous / next
   * record. Omit to hide them (the view wasn't opened from a list).
   */
  navigation?: EntityDetailNavigation;

  // Body
  tabs?: React.ReactNode;
  children: React.ReactNode;
  sidebar?: React.ReactNode;

  // Sidebar behaviour
  sidebarDefaultSize?: number;
  sidebarMinSize?: number;
  sidebarMaxSize?: number;
  sidebarPersistKey?: string;
  sidebarDefaultOpen?: boolean;
  /**
   * Panel mode: when true, the bottom sidebar starts collapsed (only the
   * drag bar visible) so heavy embedded UIs (e.g. a chat input that
   * pre-warms the microphone on hover) don't render on first open. Ignored
   * in fullscreen mode — that one uses `sidebarDefaultOpen`.
   */
  sidebarDefaultCollapsed?: boolean;
  /**
   * Panel mode: let the bottom sidebar hug its content (capped at its dragged /
   * default height) instead of always reserving the full height. Use while the
   * sidebar is only a composer (a chat with no conversation yet), so the details
   * above it can use the otherwise empty space. Ignored in fullscreen mode.
   */
  sidebarFitContent?: boolean;
  /**
   * Panel mode: let the bottom sidebar take whatever height the details above it
   * do not need, never less than its default size. Use while the sidebar is a
   * conversation that has messages: on a tall panel with a short details list the
   * chat grows into the empty space instead of staying a small fixed box under it.
   * Dragging the handle still fixes the height. Ignored in fullscreen mode, and
   * when `sidebarFitContent` is set.
   */
  sidebarFill?: boolean;

  /**
   * Panel mode: draw the horizontal divider line above the bottom sidebar.
   * Defaults to `true`. Pass `false` while the sidebar has nothing above its
   * composer (e.g. a chat with no messages yet) so an empty panel isn't cut
   * in two; the resize handle keeps working either way.
   */
  sidebarDivider?: boolean;

  /**
   * Lock the sidebar always-open in fullscreen mode — the toggle button is
   * hidden and the open/closed state is no longer persisted. Resize still
   * works. Use for panels where the sidebar is essential context (e.g. the
   * task chat in fullscreen) and should never be dismissed.
   */
  sidebarLocked?: boolean;

  /**
   * When `true`, fullscreen mode renders as a fixed overlay (using
   * `topOffset` + `leftOffset`) regardless of whether `mode` is controlled
   * or uncontrolled. When `false`, fullscreen renders inline (caller is
   * mounting it inside a sized route container). Defaults to `true` for
   * uncontrolled callers (the panel↔fullscreen toggle case) and `false`
   * for controlled callers (route-page case).
   */
  fullscreenOverlay?: boolean;

  // Layout
  loading?: boolean;
  className?: string;
  contentClassName?: string;
}

/** Max share of the panel the bottom region takes before the user resizes it. */
const DEFAULT_SIDEBAR_MAX_SHARE = 35;

function toCssLength(value: number | string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  return typeof value === "number" ? `${value}px` : value;
}

/** Fullscreen layout: the record content never gets narrower than this when a sidebar is open. */
const FULLSCREEN_MIN_CONTENT_WIDTH = 360;
/** Fullscreen layout: the narrowest the sidebar is squeezed to so the content can keep its width. */
const FULLSCREEN_MIN_SIDEBAR_WIDTH = 240;

function readNumberFromStorage(key: string | undefined, fallback: number, min: number): number {
  if (!key || typeof window === "undefined") return fallback;
  const raw = window.localStorage.getItem(`${key}:size`);
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

function readBoolFromStorage(key: string | undefined, fallback: boolean): boolean {
  if (!key || typeof window === "undefined") return fallback;
  const raw = window.localStorage.getItem(`${key}:open`);
  if (raw === null) return fallback;
  return raw === "true";
}

export function EntityDetailView(props: Readonly<EntityDetailViewProps>) {
  const { mode: controlledMode, defaultMode = "panel", onToggleExpand } = props;

  const [internalMode, setInternalMode] = React.useState<EntityDetailMode>(
    controlledMode ?? defaultMode,
  );

  // Mirror the controlled value into internal state so consumers can freely
  // switch between controlled and uncontrolled without losing track.
  React.useEffect(() => {
    if (controlledMode) setInternalMode(controlledMode);
  }, [controlledMode]);

  const activeMode: EntityDetailMode = controlledMode ?? internalMode;

  const handleToggleExpand = React.useCallback(() => {
    if (onToggleExpand) {
      onToggleExpand();
    } else {
      setInternalMode((current) =>
        current === "panel" ? "fullscreen" : "panel",
      );
    }
  }, [onToggleExpand]);

  const isExpanded = activeMode === "fullscreen";

  // `isOpen={false}` hides the panel; fullscreen ignores it (see the prop docs).
  if (props.isOpen === false && !isExpanded) return null;

  // If mode is controlled but no onToggleExpand is provided, the expand
  // button has no way to act — hide it unless the caller forces it visible.
  const canExpand = onToggleExpand !== undefined || controlledMode === undefined;
  const sharedHeader: HeaderRenderProps = {
    avatar: props.avatar,
    title: props.title,
    titleWrap: props.titleWrap,
    actions: props.actions,
    onBack: props.onBack,
    backPlacement: props.backPlacement,
    backRowActions: props.backRowActions,
    onClose: props.onClose,
    isExpanded,
    onToggleExpand: handleToggleExpand,
    showExpandButton: props.showExpandButton ?? canExpand,
    showCloseButton: props.showCloseButton ?? true,
    navigation: props.navigation,
  };

  // Non-overlay fullscreen (route-page case) renders inline in the caller's
  // own container. No geometry animation needed.
  const overlay = props.fullscreenOverlay ?? controlledMode === undefined;
  if (isExpanded && !overlay) {
    return <InlineFullscreenLayout {...props} {...sharedHeader} />;
  }

  return <AnimatedShell {...props} {...sharedHeader} mode={activeMode} />;
}

interface HeaderRenderProps {
  avatar?: React.ReactNode;
  title?: React.ReactNode;
  titleWrap?: boolean;
  actions?: React.ReactNode;
  onBack?: () => void;
  backPlacement?: "inline" | "above";
  backRowActions?: React.ReactNode;
  onClose?: () => void;
  isExpanded: boolean;
  onToggleExpand: () => void;
  showExpandButton: boolean;
  showCloseButton: boolean;
  navigation?: EntityDetailNavigation;
}

function withShortcut(label: string, shortcut: string | undefined): string {
  return shortcut ? `${label} (${shortcut})` : label;
}

function NavigationControls({ navigation }: Readonly<{ navigation: EntityDetailNavigation }>) {
  const labels = useUiLabels().entityDetailView;
  const previousLabel = navigation.previousLabel ?? labels.previous;
  const nextLabel = navigation.nextLabel ?? labels.next;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-7"
        onClick={navigation.onPrevious}
        disabled={!navigation.onPrevious}
        aria-label={previousLabel}
        aria-keyshortcuts={navigation.previousShortcut}
        title={withShortcut(previousLabel, navigation.previousShortcut)}
      >
        <ChevronUp className="size-4 text-muted-foreground" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-7"
        onClick={navigation.onNext}
        disabled={!navigation.onNext}
        aria-label={nextLabel}
        aria-keyshortcuts={navigation.nextShortcut}
        title={withShortcut(nextLabel, navigation.nextShortcut)}
      >
        <ChevronDown className="size-4 text-muted-foreground" />
      </Button>
    </>
  );
}

function HeaderControls({
  onClose,
  isExpanded,
  onToggleExpand,
  showExpandButton,
  showCloseButton,
  navigation,
}: Readonly<Pick<
  HeaderRenderProps,
  "onClose" | "isExpanded" | "onToggleExpand" | "showExpandButton" | "showCloseButton" | "navigation"
>>) {
  const uiLabels = useUiLabels();
  const labels = uiLabels.entityDetailView;
  return (
    <div className="flex items-center gap-1.5">
      {navigation && <NavigationControls navigation={navigation} />}
      {showExpandButton && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7"
          onClick={onToggleExpand}
          aria-label={isExpanded ? labels.minimize : labels.expand}
          title={isExpanded ? labels.minimize : labels.expand}
        >
          {isExpanded ? (
            <Minimize className="size-4 text-muted-foreground" />
          ) : (
            <Maximize className="size-4 text-muted-foreground" />
          )}
        </Button>
      )}
      {showCloseButton && onClose && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7"
          onClick={onClose}
          aria-label={uiLabels.close}
          title={uiLabels.close}
        >
          {/* Lucide's X only fills half its box, so at size-4 it reads smaller
              than Maximize next to it. Drawn larger, with the stroke scaled
              back so the line weight still matches the other header icons. */}
          <X className="size-[18px] text-muted-foreground" strokeWidth={1.78} />
        </Button>
      )}
    </div>
  );
}

function HeaderRow({
  avatar,
  title,
  titleWrap,
  actions,
  onBack,
  backPlacement = "inline",
  backRowActions,
  onClose,
  isExpanded,
  onToggleExpand,
  showExpandButton,
  showCloseButton,
  navigation,
}: Readonly<HeaderRenderProps>) {
  const labels = useUiLabels();
  const backAbove = backPlacement === "above" && !!onBack;
  const backButton = onBack ? (
    <Button
      variant="ghost"
      size="icon-sm"
      className="size-7"
      onClick={onBack}
      aria-label={labels.back}
      title={labels.back}
    >
      <ChevronLeft className="size-4 text-muted-foreground" />
    </Button>
  ) : null;

  const row = (
    <div
      className={cn(
        // 12px above + 13px below: with 28px controls the row is 53px and its
        // contents centre on a whole pixel (26px), the same line the page
        // toolbar next to the panel centres on (52px + 1px border).
        "flex gap-2 px-3 md:px-4 pt-3 pb-[13px] flex-shrink-0 min-h-[52px]",
        // Under its own back row: that row already gives the space above.
        backAbove && "pt-1",
        // A wrapping title makes the row taller than its controls, so pin the
        // avatar and buttons to the first line instead of floating them in the
        // vertical middle of a multi-line block.
        titleWrap ? "items-start" : "items-center",
      )}
    >
      {!backAbove && backButton}
      {avatar && <div className="flex-shrink-0">{avatar}</div>}
      <div className="flex-1 min-w-0">
        {title && (
          <div
            className={cn(
              "text-[15px] font-medium",
              // `truncate` is an `overflow: hidden` box — keep it off whenever
              // the title is meant to wrap, or the content scrolls inside it.
              titleWrap ? "break-words" : "truncate",
            )}
          >
            {title}
          </div>
        )}
      </div>
      {/* One group, so panel actions sit as close to Expand/Close as those
          two sit to each other instead of a full row gap away. */}
      <div className="flex items-center gap-1.5">
        {actions && (
          <div className="flex items-center gap-1.5">{actions}</div>
        )}
        <HeaderControls
          onClose={onClose}
          isExpanded={isExpanded}
          onToggleExpand={onToggleExpand}
          showExpandButton={showExpandButton}
          showCloseButton={showCloseButton}
          navigation={navigation}
        />
      </div>
    </div>
  );

  if (!backAbove) return row;
  return (
    <div className="flex flex-shrink-0 flex-col">
      {/* -ml-1.5 lines the chevron up with the avatar's left edge below it. */}
      <div className="flex items-center justify-between gap-2 px-3 pt-2 md:px-4">
        <div className="-ml-1.5">{backButton}</div>
        {backRowActions && <div className="flex items-center gap-1.5">{backRowActions}</div>}
      </div>
      {row}
    </div>
  );
}

/** Props the root resolves itself (mode, visibility, overlay) and layouts never read. */
type RootOnlyProps = "mode" | "defaultMode" | "isOpen" | "fullscreenOverlay";
type LayoutProps = Omit<EntityDetailViewProps, RootOnlyProps> & HeaderRenderProps;
/** The inline fullscreen layout has no panel geometry and no collapsible bottom sidebar. */
type InlineFullscreenLayoutProps = Omit<
  LayoutProps,
  | "width"
  | "topOffset"
  | "leftOffset"
  | "zIndex"
  | "sidebarDefaultCollapsed"
  | "sidebarFitContent"
  | "sidebarFill"
>;

/* ---------------------------------------------------------------- */
/*  Unified animated shell                                            */
/*                                                                    */
/*  A single fixed-positioned container whose `left` + `width` are    */
/*  computed from the active mode and smoothly interpolated via CSS   */
/*  transitions. The inner body swaps between panel-layout and        */
/*  fullscreen-layout, but the outer box just morphs its bounds —     */
/*  no cross-fade of differently-shaped contents.                     */
/* ---------------------------------------------------------------- */

/** When a panel last left the page; the next one takes its place or slides in. */
let lastPanelGoneAt = Number.NEGATIVE_INFINITY;

/**
 * Slides a panel in when it opens beside the page. A panel that replaces
 * another one (previous / next, a record opened from a record) stays still.
 */
function usePanelEntrance(ref: React.RefObject<HTMLDialogElement | null>, enabled: boolean) {
  const enabledOnMount = React.useRef(enabled);
  React.useLayoutEffect(() => {
    const replaced = performance.now() - lastPanelGoneAt < 100;
    if (enabledOnMount.current && !replaced && !motionDisabled()) {
      ref.current?.animate(
        [{ opacity: 0, transform: "translateX(40px)" }, { opacity: 1, transform: "none" }],
        { duration: 300, easing: MOTION_EASE },
      );
    }
    return () => {
      lastPanelGoneAt = performance.now();
    };
  }, [ref]);
}

function AnimatedShell({
  mode,
  onClose,
  onBack,
  backPlacement,
  backRowActions,
  width = 500,
  topOffset = 60,
  leftOffset = 64,
  zIndex = 50,
  title,
  titleWrap,
  avatar,
  actions,
  isExpanded,
  onToggleExpand,
  showExpandButton,
  showCloseButton,
  navigation,
  subheader,
  tabs,
  children,
  sidebar,
  sidebarDefaultSize,
  sidebarMinSize,
  sidebarMaxSize,
  sidebarPersistKey,
  sidebarDefaultOpen,
  sidebarDefaultCollapsed = false,
  sidebarDivider = true,
  sidebarFitContent = false,
  sidebarFill = false,
  sidebarLocked = false,
  loading,
  className,
  contentClassName,
}: LayoutProps & { mode: EntityDetailMode }) {
  const widthCss = toCssLength(width, "500px");
  const topCss = toCssLength(topOffset, "60px");
  const leftOffsetCss = toCssLength(leftOffset, "64px");

  const isFullscreen = mode === "fullscreen";
  const shellRef = React.useRef<HTMLDialogElement>(null);
  usePanelEntrance(shellRef, !isFullscreen);

  // On phones the panel covers the whole viewport (see the panel-mode classes
  // below), so there is no page strip left to tap on. Escape closes it, unless
  // an inner layer (popover, dialog, inline editor) already handled the key or
  // the user is typing in a field.
  React.useEffect(() => {
    if (!onClose || typeof window === "undefined") return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (!window.matchMedia("(max-width: 767px)").matches) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")) return;
      onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  const header = (
    <HeaderRow
      avatar={avatar}
      title={title}
      titleWrap={titleWrap}
      actions={actions}
      onBack={onBack}
      backPlacement={backPlacement}
      backRowActions={backRowActions}
      onClose={onClose}
      isExpanded={isExpanded}
      onToggleExpand={onToggleExpand}
      showExpandButton={showExpandButton}
      showCloseButton={showCloseButton}
      navigation={navigation}
    />
  );

  // Panel mode renders IN-FLOW inside the shell's panel slot. `ObjectPanelHost`
  // lays the slot out as a flex row next to the module content and owns all
  // spacing (chrome gaps + inter-panel gaps), so the shell just fills its
  // column at the requested width. Fullscreen keeps the fixed overlay below.
  if (!isFullscreen) {
    return (
      <dialog
        ref={shellRef}
        open
        aria-modal="false"
        // On a phone the panel covers the screen: the app's own top bar steps aside for it.
        data-mobile-fullscreen-panel
        className={cn(
          // Reset the native <dialog> box (fit-content size, centering, UA colours).
          "inset-auto m-0 h-auto w-auto max-h-none max-w-none p-0 text-inherit",
          // No explicit height — the panel slot (ObjectPanelHost) stretches it
          // to fill the slot's content box (which is offset below the header).
          // No card chrome: the panel sits on the shell background next to
          // the module content and attaches to it (or to the panel before it)
          // with a left divider.
          "relative flex shrink-0 flex-col overflow-hidden border-l border-border bg-background",
          // Phones: a side column would overflow the viewport (pushing the
          // header buttons off-screen), so the panel becomes a full-screen
          // layer instead. The inline `width` is overridden with `!w-full`.
          "max-md:fixed max-md:inset-0 max-md:z-50 max-md:!w-full max-md:border-l-0",
          className,
        )}
        style={{ width: widthCss }}
      >
        {header}
        <PanelBody
          shellRef={shellRef}
          subheader={subheader}
          tabs={tabs}
          sidebar={sidebar}
          loading={loading}
          contentClassName={contentClassName}
          sidebarDefaultSize={sidebarDefaultSize ?? 320}
          sidebarMinSize={sidebarMinSize ?? 120}
          sidebarMaxSize={sidebarMaxSize}
          sidebarPersistKey={sidebarPersistKey}
          sidebarDefaultCollapsed={sidebarDefaultCollapsed}
          sidebarDivider={sidebarDivider}
          sidebarFitContent={sidebarFitContent}
          sidebarFill={sidebarFill}
        >
          {children}
        </PanelBody>
      </dialog>
    );
  }

  // Fullscreen overlay — a fixed, rounded card sitting exactly over the module
  // content card. Its edges come from `useContentAreaBounds`: `top`/`left` are
  // the content card's origin; the right + bottom insets are CSS vars kept in
  // sync with the card's rect, so the overlay carries the same 8px chrome gap as
  // every other card and shrinks off any open Agent / Calendar / Notifications
  // drawer on the right — no width math, no square edge-to-edge fill.
  return (
    <dialog
      ref={shellRef}
      open
      aria-modal="false"
      className={cn(
        // Reset the native <dialog> box (fit-content size, UA colours).
        "m-0 h-auto w-auto max-h-none max-w-none p-0 text-inherit",
        "fixed flex flex-col overflow-hidden rounded-xl bg-background",
        "transition-[right,bottom] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
        className,
      )}
      style={{
        top: topCss,
        left: leftOffsetCss,
        right: "var(--object-panel-drawer-inset, 8px)",
        bottom: "var(--object-panel-content-bottom-inset, 8px)",
        zIndex,
      }}
    >
      {header}
      <FullscreenBody
        subheader={subheader}
        tabs={tabs}
        sidebar={sidebar}
        loading={loading}
        contentClassName={contentClassName}
        sidebarDefaultSize={sidebarDefaultSize ?? 500}
        sidebarMinSize={sidebarMinSize ?? 320}
        sidebarMaxSize={sidebarMaxSize ?? 900}
        sidebarPersistKey={sidebarPersistKey}
        sidebarDefaultOpen={sidebarDefaultOpen ?? true}
        sidebarLocked={sidebarLocked}
      >
        {children}
      </FullscreenBody>
    </dialog>
  );
}

/* ---------------------------------------------------------------- */
/*  Panel-mode body: tabs on top, content fills, bottom sidebar      */
/* ---------------------------------------------------------------- */

interface PanelBodyProps {
  shellRef: React.RefObject<HTMLElement | null>;
  subheader?: React.ReactNode;
  tabs?: React.ReactNode;
  children: React.ReactNode;
  sidebar?: React.ReactNode;
  sidebarDefaultSize: number;
  sidebarMinSize: number;
  sidebarMaxSize?: number;
  sidebarPersistKey?: string;
  sidebarDefaultCollapsed: boolean;
  sidebarDivider: boolean;
  sidebarFitContent: boolean;
  sidebarFill: boolean;
  loading?: boolean;
  contentClassName?: string;
}

/** The bottom region's sizing: hug the content, grow into the free space, or a set height. */
function sidebarStyle(
  fitContent: boolean,
  fill: boolean,
  collapsed: boolean,
  openHeight: number | string,
): React.CSSProperties {
  if (fitContent && !collapsed) return { maxHeight: openHeight };
  if (fill) return { flex: "1 1 0%", minHeight: openHeight };
  return { height: collapsed ? 8 : openHeight };
}

function PanelBody({
  shellRef,
  subheader,
  tabs,
  children,
  sidebar,
  sidebarDefaultSize,
  sidebarMinSize,
  sidebarMaxSize,
  sidebarPersistKey,
  sidebarDefaultCollapsed,
  sidebarDivider,
  sidebarFitContent,
  sidebarFill,
  loading,
  contentClassName,
}: Readonly<PanelBodyProps>) {
  const labels = useUiLabels().entityDetailView;
  const [sidebarHeight, setSidebarHeight] = React.useState<number>(() =>
    readNumberFromStorage(sidebarPersistKey, sidebarDefaultSize, sidebarMinSize),
  );
  // Until the user drags the handle (or a saved size exists) the bottom region
  // only takes its default size while that stays a modest share of the panel,
  // so on a short viewport the details above it keep most of the height
  // instead of shrinking into a small scroll box.
  const [userSized, setUserSized] = React.useState<boolean>(() => {
    if (!sidebarPersistKey || typeof window === "undefined") return false;
    return window.localStorage.getItem(`${sidebarPersistKey}:size`) !== null;
  });
  const [collapsed, setCollapsed] = React.useState<boolean>(() => {
    if (typeof window === "undefined") return sidebarDefaultCollapsed;
    if (!sidebarPersistKey) return sidebarDefaultCollapsed;
    const stored = window.localStorage.getItem(`${sidebarPersistKey}:collapsed`);
    if (stored === null) return sidebarDefaultCollapsed;
    return stored === "1";
  });

  React.useEffect(() => {
    if (!sidebarPersistKey || typeof window === "undefined") return;
    const id = window.setTimeout(() => {
      window.localStorage.setItem(`${sidebarPersistKey}:size`, String(sidebarHeight));
    }, 150);
    return () => window.clearTimeout(id);
  }, [sidebarPersistKey, sidebarHeight]);

  React.useEffect(() => {
    if (!sidebarPersistKey || typeof window === "undefined") return;
    window.localStorage.setItem(`${sidebarPersistKey}:collapsed`, collapsed ? "1" : "0");
  }, [sidebarPersistKey, collapsed]);

  const tabsRowRef = React.useRef<HTMLDivElement>(null);
  const sidebarRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef(false);
  const startYRef = React.useRef(0);
  const startHeightRef = React.useRef(0);
  const maxHeightRef = React.useRef<number>(Number.POSITIVE_INFINITY);
  const rafRef = React.useRef<number | null>(null);
  const pendingHeightRef = React.useRef<number | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);

  const handlePointerDown = React.useCallback(
    (e: React.PointerEvent) => {
      if (!sidebar) return;
      e.preventDefault();
      dragRef.current = true;
      startYRef.current = e.clientY;
      startHeightRef.current = sidebarHeight;
      const shell = shellRef.current;
      const tabsEl = tabsRowRef.current;
      const shellHeight = shell?.offsetHeight ?? 800;
      const tabsBottom = tabsEl
        ? tabsEl.getBoundingClientRect().bottom -
          (shell?.getBoundingClientRect().top ?? 0)
        : 80;
      const maxFromTabs = shellHeight - tabsBottom;
      maxHeightRef.current = Math.min(sidebarMaxSize ?? Number.POSITIVE_INFINITY, maxFromTabs);
      // Start from what is actually on screen, not the uncapped default.
      startHeightRef.current = sidebarRef.current?.offsetHeight ?? sidebarHeight;
      setSidebarHeight(startHeightRef.current);
      setUserSized(true);
      setIsDragging(true);
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    },
    [sidebar, sidebarHeight, shellRef, sidebarMaxSize],
  );

  const handlePointerMove = React.useCallback(
    (e: React.PointerEvent) => {
      if (!dragRef.current) return;
      const delta = startYRef.current - e.clientY;
      const next = Math.max(
        sidebarMinSize,
        Math.min(maxHeightRef.current, startHeightRef.current + delta),
      );
      pendingHeightRef.current = next;
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        if (pendingHeightRef.current !== null) {
          setSidebarHeight(pendingHeightRef.current);
          pendingHeightRef.current = null;
        }
      });
    },
    [sidebarMinSize],
  );

  const handlePointerUp = React.useCallback((e: React.PointerEvent) => {
    if (!dragRef.current) return;
    dragRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (pendingHeightRef.current !== null) {
      setSidebarHeight(pendingHeightRef.current);
      pendingHeightRef.current = null;
    }
    setIsDragging(false);
    try {
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const toggleCollapsed = React.useCallback(() => {
    setCollapsed((v) => !v);
  }, []);

  // Open height of the bottom region: the dragged / saved size, or until the
  // user resizes it the default capped to a share of the panel.
  const openSidebarHeight = userSized
    ? sidebarHeight
    : `min(${sidebarHeight}px, ${DEFAULT_SIDEBAR_MAX_SHARE}%)`;
  // `sidebarFill`: until the user sizes it, the bottom region takes the space the
  // details leave over (at least its default size) and the details hug their content.
  const fillSidebar = sidebarFill && !sidebarFitContent && !userSized && !collapsed;

  return (
    <>
      {subheader && (
        <div className="flex-shrink-0">{subheader}</div>
      )}
      {tabs && (
        <div ref={tabsRowRef} className="flex-shrink-0">
          {tabs}
        </div>
      )}

      {/* Details — fill the panel and scroll. With no conversation yet the
          chat below collapses to just the composer, so the details extend all
          the way down to the input field. */}
      <div
        className={cn(
          "min-h-0 overflow-y-auto overflow-x-hidden transition-opacity duration-200",
          fillSidebar ? "flex-initial" : "flex-1",
          loading ? "opacity-0" : "opacity-100",
          contentClassName,
        )}
      >
        {children}
      </div>

      {sidebar && (
        // Resizable bottom region with a drag handle so the user can adjust
        // its height (double-click to collapse) — this is what lets the
        // Details list above it grow when it would otherwise be cut off and
        // forced to scroll. The grab line is always visible so the affordance
        // is discoverable regardless of whether a conversation exists yet.
        <div
          ref={sidebarRef}
          className={cn(
            "relative flex-shrink-0 bg-background flex flex-col",
            !isDragging && "transition-[height] duration-200 ease-out",
          )}
          // `sidebarFitContent`: hug the content (the composer alone) up to the
          // open height, so the details above can use the space a fixed
          // height would leave empty.
          style={sidebarStyle(sidebarFitContent, fillSidebar, collapsed, openSidebarHeight)}
        >
          {!collapsed && (
            <div className={cn("min-h-0 overflow-hidden", !sidebarFitContent && "flex-1")}>{sidebar}</div>
          )}
          {/* Full-width resize handle overlaying the top edge. The visible
              horizontal line always spans the panel so it reads as a clear
              divider between the Details list and the chat below; drag it to
              resize, double-click to collapse. */}
          <div
            role="separator"
            aria-orientation="horizontal"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onDoubleClick={toggleCollapsed}
            className="absolute inset-x-0 top-0 h-2 -translate-y-1/2 cursor-row-resize flex items-center justify-center group z-10"
            title={labels.resizeOrCollapse}
          >
            {/* Full-width divider line (callers can switch it off, see
                `sidebarDivider`). */}
            {sidebarDivider && (
              <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-border group-hover:bg-muted-foreground/40 transition-colors pointer-events-none" />
            )}
            {/* Centered grab pill — surfaces on hover to signal it's draggable. */}
            <div className="relative h-[3px] w-9 rounded-full bg-transparent group-hover:bg-gray-400 dark:group-hover:bg-muted-foreground/60 transition-colors pointer-events-none" />
          </div>
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- */
/*  Fullscreen-mode body: tabs + sidebar toggle, content + right     */
/*  sidebar side-by-side.                                            */
/* ---------------------------------------------------------------- */

interface FullscreenBodyProps {
  subheader?: React.ReactNode;
  tabs?: React.ReactNode;
  children: React.ReactNode;
  sidebar?: React.ReactNode;
  sidebarDefaultSize: number;
  sidebarMinSize: number;
  sidebarMaxSize: number;
  sidebarPersistKey?: string;
  sidebarDefaultOpen: boolean;
  sidebarLocked?: boolean;
  loading?: boolean;
  contentClassName?: string;
}

function FullscreenBody({
  subheader,
  tabs,
  children,
  sidebar,
  sidebarDefaultSize,
  sidebarMinSize,
  sidebarMaxSize,
  sidebarPersistKey,
  sidebarDefaultOpen,
  sidebarLocked = false,
  loading,
  contentClassName,
}: Readonly<FullscreenBodyProps>) {
  const labels = useUiLabels().entityDetailView;
  const [sidebarWidth, setSidebarWidth] = React.useState<number>(() =>
    readNumberFromStorage(sidebarPersistKey, sidebarDefaultSize, sidebarMinSize),
  );
  // When the sidebar is locked open, ignore both the prop default and any
  // persisted "open" flag — the caller has declared the sidebar essential
  // and we don't want a stale localStorage value to hide it.
  const [sidebarOpenRaw, setSidebarOpen] = React.useState<boolean>(() =>
    sidebarLocked ? true : readBoolFromStorage(sidebarPersistKey, sidebarDefaultOpen),
  );
  const sidebarOpen = sidebarLocked ? true : sidebarOpenRaw;

  React.useEffect(() => {
    if (!sidebarPersistKey || typeof window === "undefined") return;
    window.localStorage.setItem(`${sidebarPersistKey}:size`, String(sidebarWidth));
  }, [sidebarPersistKey, sidebarWidth]);

  React.useEffect(() => {
    if (sidebarLocked) return;
    if (!sidebarPersistKey || typeof window === "undefined") return;
    window.localStorage.setItem(`${sidebarPersistKey}:open`, sidebarOpen ? "true" : "false");
  }, [sidebarPersistKey, sidebarOpen, sidebarLocked]);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef(false);

  // The sidebar must never squeeze the record content into a sliver: a width
  // saved on a big screen (or the 500px default) would otherwise leave ~120px
  // for the content once the module sidebar and a narrow window have eaten the
  // overlay's width. Track the body width and cap the sidebar so the content
  // keeps `FULLSCREEN_MIN_CONTENT_WIDTH`. The saved width is left untouched, so
  // it is back as soon as there is room again.
  const [containerWidth, setContainerWidth] = React.useState<number | null>(null);
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      setContainerWidth(entries[0]?.contentRect.width ?? null);
    });
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const maxFitSidebarWidth =
    containerWidth === null
      ? Number.POSITIVE_INFINITY
      : Math.max(FULLSCREEN_MIN_SIDEBAR_WIDTH, containerWidth - FULLSCREEN_MIN_CONTENT_WIDTH);
  const maxFitSidebarWidthRef = React.useRef(maxFitSidebarWidth);
  maxFitSidebarWidthRef.current = maxFitSidebarWidth;
  const effectiveSidebarWidth = Math.min(sidebarWidth, maxFitSidebarWidth);

  const handleResizeMouseDown = React.useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    dragRef.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }, []);

  // Keyboard resizing: the handle sits on the sidebar's left edge, so
  // ArrowLeft widens the sidebar and ArrowRight narrows it.
  const handleResizeKeyDown = React.useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const delta = e.key === "ArrowLeft" ? 16 : -16;
      setSidebarWidth((w) => {
        const fit = maxFitSidebarWidthRef.current;
        return Math.max(sidebarMinSize, Math.min(sidebarMaxSize, fit, Math.min(w, fit) + delta));
      });
    },
    [sidebarMinSize, sidebarMaxSize],
  );

  React.useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const container = containerRef.current;
      const rightEdge = container
        ? container.getBoundingClientRect().right
        : window.innerWidth;
      const next = Math.max(
        sidebarMinSize,
        Math.min(sidebarMaxSize, maxFitSidebarWidthRef.current, rightEdge - e.clientX),
      );
      setSidebarWidth(next);
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
  }, [sidebarMinSize, sidebarMaxSize]);

  return (
    // `overflow-clip` (not `hidden`): a clipped box is never a scroll container,
    // so focus / scrollIntoView on something inside can't slide the whole body
    // sideways with no way back.
    <div ref={containerRef} className="flex-1 min-h-0 min-w-0 flex flex-col overflow-clip">
      {subheader && (
        <div className="flex-shrink-0">{subheader}</div>
      )}
      {(tabs || sidebar) && (
        <div className="relative flex-shrink-0">
          {tabs}
          {sidebar && !sidebarLocked && (
            <div className="absolute top-0 right-0 h-full flex items-center pr-2">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setSidebarOpen((v) => !v)}
                aria-label={sidebarOpen ? labels.hideSidebar : labels.showSidebar}
                title={sidebarOpen ? labels.hideSidebar : labels.showSidebar}
              >
                {sidebarOpen ? (
                  <PanelLeftOpen className="h-4 w-4 text-muted-foreground" />
                ) : (
                  <PanelRightOpen className="h-4 w-4 text-muted-foreground" />
                )}
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-1 min-h-0 min-w-0 overflow-clip">
        <div className="flex-1 flex flex-col min-h-0 min-w-0">
          <div
            className={cn(
              "flex-1 overflow-y-auto overflow-x-hidden transition-opacity duration-200",
              loading ? "opacity-0" : "opacity-100",
              contentClassName,
            )}
          >
            {children}
          </div>
        </div>

        {sidebar && sidebarOpen && (
          <div
            className="relative flex-shrink-0 bg-background border-l border-border flex flex-col"
            style={{ width: effectiveSidebarWidth }}
          >
            {/* A focusable separator is the ARIA window-splitter pattern (arrow
                keys resize), which jsx-a11y counts as non-interactive. */}
            {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
            <div
              className="absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize z-10 group"
              onMouseDown={handleResizeMouseDown}
              onKeyDown={handleResizeKeyDown}
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-valuenow={effectiveSidebarWidth}
              aria-valuemin={sidebarMinSize}
              aria-valuemax={sidebarMaxSize}
              title={labels.resize}
            >
              {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
              <div className="absolute inset-y-0 -left-1 -right-1 flex items-center justify-center">
                <div className="h-6 w-1 rounded-full bg-transparent group-hover:bg-border transition-colors" />
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">{sidebar}</div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/*  Inline fullscreen layout: caller renders this inside their own   */
/*  sized route container. No animation, no fixed positioning.       */
/* ---------------------------------------------------------------- */

function InlineFullscreenLayout({
  onClose,
  onBack,
  backPlacement,
  backRowActions,
  title,
  titleWrap,
  avatar,
  actions,
  isExpanded,
  onToggleExpand,
  showExpandButton,
  showCloseButton,
  navigation,
  subheader,
  tabs,
  children,
  sidebar,
  sidebarDefaultSize = 500,
  sidebarMinSize = 320,
  sidebarMaxSize = 900,
  sidebarPersistKey,
  sidebarDefaultOpen = true,
  sidebarLocked = false,
  loading,
  className,
  contentClassName,
}: Readonly<InlineFullscreenLayoutProps>) {
  return (
    <div className={cn("h-full w-full flex flex-col bg-background", className)}>
      <HeaderRow
        avatar={avatar}
        title={title}
        titleWrap={titleWrap}
        actions={actions}
        onBack={onBack}
        backPlacement={backPlacement}
        backRowActions={backRowActions}
        onClose={onClose}
        isExpanded={isExpanded}
        onToggleExpand={onToggleExpand}
        showExpandButton={showExpandButton}
        showCloseButton={showCloseButton}
        navigation={navigation}
      />
      <FullscreenBody
        subheader={subheader}
        tabs={tabs}
        sidebar={sidebar}
        loading={loading}
        contentClassName={contentClassName}
        sidebarDefaultSize={sidebarDefaultSize}
        sidebarMinSize={sidebarMinSize}
        sidebarMaxSize={sidebarMaxSize}
        sidebarPersistKey={sidebarPersistKey}
        sidebarDefaultOpen={sidebarDefaultOpen}
        sidebarLocked={sidebarLocked}
      >
        {children}
      </FullscreenBody>
    </div>
  );
}
