import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cn } from './cn';

interface TabsContextValue {
  value: string;
  select: (value: string) => void;
  idFor: (part: 'tab' | 'panel', value: string) => string;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabs(component: string): TabsContextValue {
  const context = useContext(TabsContext);
  if (!context) throw new Error(`<${component}> must be used inside <Tabs>`);
  return context;
}

export interface TabsProps {
  /** The selected tab's value. */
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  className?: string;
}

/**
 * The platform's record tabs (Details, Activity, …): an underlined strip.
 * Selection follows focus; the arrow keys, Home and End move between tabs.
 */
export function Tabs({ value, onValueChange, children, className }: Readonly<TabsProps>) {
  const base = useId();
  const context: TabsContextValue = {
    value,
    select: onValueChange,
    idFor: (part, tab) => `${base}-${part}-${tab}`,
  };
  return (
    <TabsContext.Provider value={context}>
      <div data-slot="tabs" className={cn('wui-tabs', className)}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export interface TabListProps {
  /** Names the tab strip for screen readers, e.g. the record's name. */
  'aria-label': string;
  children: ReactNode;
  className?: string;
}

const KEY_STEPS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };

export function TabList({ children, className, ...props }: Readonly<TabListProps>) {
  const { select } = useTabs('TabList');

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'),
    );
    const at = tabs.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    let next: number | null = null;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else if (event.key in KEY_STEPS) {
      const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
      const step = KEY_STEPS[event.key] * (rtl ? -1 : 1);
      next = (at + step + tabs.length) % tabs.length;
    }
    if (next === null) return;
    event.preventDefault();
    const target = tabs[next];
    target.focus();
    if (target.dataset.value) select(target.dataset.value);
  };

  return (
    <div
      role="tablist"
      aria-label={props['aria-label']}
      className={cn('wui-tabs__list', className)}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}

export interface TabProps {
  value: string;
  children: ReactNode;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** A count shown after the label, as the platform does for activities. */
  count?: number;
  disabled?: boolean;
}

export function Tab({ value, children, icon: Icon, count, disabled }: Readonly<TabProps>) {
  const { value: selected, select, idFor } = useTabs('Tab');
  const active = selected === value;
  const ref = useRef<HTMLButtonElement | null>(null);
  const mounted = useRef(false);

  // Keep the selected tab in view when the strip scrolls, but never on mount.
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      id={idFor('tab', value)}
      data-value={value}
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      disabled={disabled}
      className="wui-tabs__tab"
      onClick={() => select(value)}
    >
      {Icon ? <Icon className="wui-tabs__icon" aria-hidden /> : null}
      <span>{children}</span>
      {count === undefined ? null : <span className="wui-tabs__count">{count}</span>}
    </button>
  );
}

export interface TabPanelProps {
  value: string;
  children: ReactNode;
  className?: string;
}

/** The selected tab's content; the others are not rendered. */
export function TabPanel({ value, children, className }: Readonly<TabPanelProps>) {
  const { value: selected, idFor } = useTabs('TabPanel');
  if (selected !== value) return null;
  return (
    <div
      role="tabpanel"
      id={idFor('panel', value)}
      aria-labelledby={idFor('tab', value)}
      tabIndex={0}
      className={cn('wui-tabs__panel', className)}
    >
      {children}
    </div>
  );
}
