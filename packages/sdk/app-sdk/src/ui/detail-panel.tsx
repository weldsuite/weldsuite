import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronUp, X } from 'lucide-react';
import { cn } from './cn';
import { Button } from './button';

export interface SplitViewProps {
  /** The list (usually an `EntityGrid`) that fills the space left of the panel. */
  children: ReactNode;
  /** The open record's `DetailPanel`, or nothing. */
  panel?: ReactNode;
  className?: string;
}

/** A list with the open record's panel beside it, as WeldCRM shows people. */
export function SplitView({ children, panel, className }: Readonly<SplitViewProps>) {
  return (
    <div data-slot="split-view" className={cn('wui-split', className)}>
      <div className="wui-split__main">{children}</div>
      {panel}
    </div>
  );
}

export interface DetailPanelProps {
  /** Names the panel for screen readers, e.g. the record's name. */
  'aria-label': string;
  /** Width in pixels beside a list (400, as the platform's record panels). */
  width?: number;
  /** Called on Escape inside the panel. */
  onClose?: () => void;
  children: ReactNode;
  className?: string;
}

/** The platform's record panel: header, tabs and body; full screen on phones. */
export function DetailPanel({
  width = 400,
  onClose,
  children,
  className,
  ...props
}: Readonly<DetailPanelProps>) {
  const style = { '--wui-panel-width': `${width}px` } as CSSProperties;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !onClose || event.defaultPrevented) return;
    event.preventDefault();
    onClose();
  };
  return (
    <aside
      data-slot="detail-panel"
      aria-label={props['aria-label']}
      className={cn('wui-panel', className)}
      style={style}
      onKeyDown={onKeyDown}
    >
      {children}
    </aside>
  );
}

export interface DetailPanelLabels {
  back: string;
  previous: string;
  next: string;
  close: string;
}

const DEFAULT_PANEL_LABELS: DetailPanelLabels = {
  back: 'Back',
  previous: 'Previous record',
  next: 'Next record',
  close: 'Close',
};

export interface DetailPanelHeaderProps {
  title: ReactNode;
  /** Shown before the title, e.g. `<Avatar>`. */
  avatar?: ReactNode;
  /** The record's own icon buttons (mail, call, a menu), before the panel controls. */
  actions?: ReactNode;
  onBack?: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onClose?: () => void;
  labels?: Partial<DetailPanelLabels>;
}

export function DetailPanelHeader({
  title,
  avatar,
  actions,
  onBack,
  onPrevious,
  onNext,
  onClose,
  labels,
}: Readonly<DetailPanelHeaderProps>) {
  const text = { ...DEFAULT_PANEL_LABELS, ...labels };
  return (
    <header className="wui-panel__header">
      {onBack ? (
        <PanelButton label={text.back} onClick={onBack}>
          <ChevronLeft className="wui-panel__icon" aria-hidden />
        </PanelButton>
      ) : null}
      <div className="wui-panel__heading">
        {avatar}
        <h2 className="wui-panel__title">{title}</h2>
      </div>
      <div className="wui-panel__actions">
        {actions}
        {onPrevious ? (
          <PanelButton label={text.previous} onClick={onPrevious}>
            <ChevronUp className="wui-panel__icon" aria-hidden />
          </PanelButton>
        ) : null}
        {onNext ? (
          <PanelButton label={text.next} onClick={onNext}>
            <ChevronDown className="wui-panel__icon" aria-hidden />
          </PanelButton>
        ) : null}
        {onClose ? (
          <PanelButton label={text.close} onClick={onClose}>
            <X className="wui-panel__icon wui-panel__icon--close" aria-hidden />
          </PanelButton>
        ) : null}
      </div>
    </header>
  );
}

export interface PanelButtonProps {
  /** The button's accessible name, also its tooltip. */
  label: string;
  onClick?: () => void;
  children: ReactNode;
  disabled?: boolean;
}

/** A 28px ghost icon button, as in the platform's panel headers. */
export function PanelButton({ label, onClick, children, disabled }: Readonly<PanelButtonProps>) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </Button>
  );
}

/** The panel's scrolling content below the header and tabs. */
export function DetailPanelBody({
  children,
  className,
}: Readonly<{ children: ReactNode; className?: string }>) {
  return <div className={cn('wui-panel__body', className)}>{children}</div>;
}
