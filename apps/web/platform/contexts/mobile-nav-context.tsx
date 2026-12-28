
import * as React from 'react';
import { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { MenuGroupProps, AppLogo } from '@/components/app-sidebar-layout';
import { useWeldAgentDrawerOpen } from '@/hooks/use-weldagent-drawer-open';
import { isPageSidePanelOpen } from '@/hooks/use-page-side-panel';

export interface ModuleInfo {
  name: string;
  icon: LucideIcon | React.ComponentType<{ className?: string }>;
  logo?: AppLogo;
  hideIconOnMobile?: boolean;
}

export type HeaderVariant = 'default' | 'glass';

interface MobileNavStateContextType {
  isOpen: boolean;
  moduleMenuItems: MenuGroupProps[];
  moduleInfo: ModuleInfo | null;
  showWeldAgent: boolean;
  weldAgentWidth: number;
  weldAgentPrefill: string | null;
  headerVariant: HeaderVariant;
  weldAgentSkipAnimation: boolean;
}

interface MobileNavActionsContextType {
  setIsOpen: (open: boolean) => void;
  toggleOpen: () => void;
  setModuleMenuItems: (items: MenuGroupProps[]) => void;
  setModuleInfo: (info: ModuleInfo | null) => void;
  setShowWeldAgent: (show: boolean) => void;
  toggleWeldAgent: () => void;
  setWeldAgentWidth: (width: number) => void;
  setWeldAgentPrefill: (text: string | null) => void;
  setHeaderVariant: (variant: HeaderVariant) => void;
  setWeldAgentSkipAnimation: (skip: boolean) => void;
}

// Split into two contexts to prevent unnecessary re-renders
const MobileNavStateContext = createContext<MobileNavStateContextType | null>(null);
const MobileNavActionsContext = createContext<MobileNavActionsContextType | null>(null);

const DEFAULT_WELDAGENT_WIDTH = 400;

/**
 * Whether two versions of a menu group look the same on screen. Which item is
 * open counts too: leaving it out kept the first page's item highlighted on
 * every page after it. Handlers and icons are rebuilt on each render, so they don't.
 */
function showsTheSameItems(before: MenuGroupProps | undefined, after: MenuGroupProps): boolean {
  if (!before || before.group !== after.group || before.items?.length !== after.items?.length) return false;
  return (after.items ?? []).every((item, i) => {
    const previous = before.items[i];
    return (
      previous.href === item.href &&
      previous.title === item.title &&
      previous.isActive === item.isActive &&
      previous.badge === item.badge &&
      previous.bold === item.bold
    );
  });
}

export function MobileNavProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [isOpenState, setIsOpenState] = useState(false);
  const [moduleMenuItemsState, setModuleMenuItemsState] = useState<MenuGroupProps[]>([]);
  const [moduleInfoState, setModuleInfoState] = useState<ModuleInfo | null>(null);
  // Single source of truth for WeldAgent open state: a sessionStorage-backed hook with broadcast events.
  // This guarantees every consumer (provider, layouts, breadcrumb header) reads the same value
  // synchronously on mount, so the panel survives navigation with no flash or layout shift.
  const [showWeldAgent, setShowWeldAgentInternal] = useWeldAgentDrawerOpen();
  const [weldAgentWidthState, setWeldAgentWidthState] = useState(DEFAULT_WELDAGENT_WIDTH);
  const [weldAgentPrefillState, setWeldAgentPrefillState] = useState<string | null>(null);
  const [headerVariantState, setHeaderVariantState] = useState<HeaderVariant>('default');
  // If we're restoring an already-open panel, suppress the slide-in animation on the very first paint
  const [weldAgentSkipAnimationState, setWeldAgentSkipAnimationState] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try { return window.sessionStorage.getItem('weldagent-open') === 'true'; } catch { return false; }
  });

  // Use refs to track if values actually changed to prevent unnecessary updates
  const menuItemsRef = useRef<MenuGroupProps[]>([]);

  const setIsOpen = useCallback((open: boolean) => {
    setIsOpenState(open);
  }, []);

  const toggleOpen = useCallback(() => {
    setIsOpenState((prev) => !prev);
  }, []);

  const setModuleMenuItems = useCallback((items: MenuGroupProps[]) => {
    const current = menuItemsRef.current;
    const hasChanged =
      current.length !== items.length ||
      items.some((group, i) => !showsTheSameItems(current[i], group));

    if (hasChanged) {
      menuItemsRef.current = items;
      setModuleMenuItemsState(items);
    }
  }, []);

  const setModuleInfo = useCallback((info: ModuleInfo | null) => {
    setModuleInfoState((prev) => {
      if (prev?.name === info?.name) return prev;
      return info;
    });
  }, []);

  // Latest open state, kept in a ref so toggle can read it without depending on a stale closure
  const showWeldAgentRef = useRef(showWeldAgent);
  useEffect(() => { showWeldAgentRef.current = showWeldAgent; }, [showWeldAgent]);

  // Taking the place of a page's own side panel (the inbox's customer panel)
  // is a swap, not a slide-in: the agent appears at once, the page hides its panel.
  const setShowWeldAgent = useCallback((show: boolean) => {
    if (show && isPageSidePanelOpen()) setWeldAgentSkipAnimationState(true);
    if (!show) setWeldAgentSkipAnimationState(false);
    setShowWeldAgentInternal(show);
    if (show) {
      window.dispatchEvent(new CustomEvent('close-detail-panels'));
    }
  }, [setShowWeldAgentInternal]);

  const toggleWeldAgent = useCallback(() => {
    const next = !showWeldAgentRef.current;
    if (next && isPageSidePanelOpen()) setWeldAgentSkipAnimationState(true);
    if (!next) setWeldAgentSkipAnimationState(false);
    setShowWeldAgentInternal(next);
    if (next) {
      window.dispatchEvent(new CustomEvent('close-detail-panels'));
    }
  }, [setShowWeldAgentInternal]);

  // After the initial render, clear the restored skip-animation flag so future open/close uses the normal animation
  useEffect(() => {
    if (weldAgentSkipAnimationState) {
      const id = requestAnimationFrame(() => setWeldAgentSkipAnimationState(false));
      return () => cancelAnimationFrame(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Close WeldAgent when a detail panel requests it
  useEffect(() => {
    const handler = () => setShowWeldAgentInternal(false);
    window.addEventListener('close-weldagent', handler);
    return () => window.removeEventListener('close-weldagent', handler);
  }, [setShowWeldAgentInternal]);

  const setWeldAgentWidth = useCallback((width: number) => {
    setWeldAgentWidthState(width);
  }, []);

  const setWeldAgentPrefill = useCallback((text: string | null) => {
    setWeldAgentPrefillState(text);
  }, []);

  const setHeaderVariant = useCallback((variant: HeaderVariant) => {
    setHeaderVariantState(variant);
  }, []);

  const setWeldAgentSkipAnimation = useCallback((skip: boolean) => {
    setWeldAgentSkipAnimationState(skip);
  }, []);

  const stateValue = React.useMemo(
    () => ({ isOpen: isOpenState, moduleMenuItems: moduleMenuItemsState, moduleInfo: moduleInfoState, showWeldAgent, weldAgentWidth: weldAgentWidthState, weldAgentPrefill: weldAgentPrefillState, headerVariant: headerVariantState, weldAgentSkipAnimation: weldAgentSkipAnimationState }),
    [isOpenState, moduleMenuItemsState, moduleInfoState, showWeldAgent, weldAgentWidthState, weldAgentPrefillState, headerVariantState, weldAgentSkipAnimationState]
  );

  const actionsValue = React.useMemo(
    () => ({ setIsOpen, toggleOpen, setModuleMenuItems, setModuleInfo, setShowWeldAgent, toggleWeldAgent, setWeldAgentWidth, setWeldAgentPrefill, setHeaderVariant, setWeldAgentSkipAnimation }),
    [setIsOpen, toggleOpen, setModuleMenuItems, setModuleInfo, setShowWeldAgent, toggleWeldAgent, setWeldAgentWidth, setWeldAgentPrefill, setHeaderVariant, setWeldAgentSkipAnimation]
  );

  return (
    <MobileNavActionsContext.Provider value={actionsValue}>
      <MobileNavStateContext.Provider value={stateValue}>
        {children}
      </MobileNavStateContext.Provider>
    </MobileNavActionsContext.Provider>
  );
}

export function useMobileNav() {
  const state = useContext(MobileNavStateContext);
  const actions = useContext(MobileNavActionsContext);
  if (!state || !actions) {
    throw new Error('useMobileNav must be used within a MobileNavProvider');
  }
  return { ...state, ...actions };
}

export function useMobileNavOptional() {
  const state = useContext(MobileNavStateContext);
  const actions = useContext(MobileNavActionsContext);
  if (!state || !actions) return null;
  return { ...state, ...actions };
}

// Separate hook for when you only need actions (avoids re-rendering on state-only changes)
export function useMobileNavActions() {
  const actions = useContext(MobileNavActionsContext);
  if (!actions) {
    throw new Error('useMobileNavActions must be used within a MobileNavProvider');
  }
  return actions;
}

// Actions only, without the throw: for components that may render outside the shell.
export function useMobileNavActionsOptional() {
  return useContext(MobileNavActionsContext);
}
