import { useEffect, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { AlertCircle, ChevronLeft, CloudOff, Eye, Loader2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useI18n } from '@/lib/i18n/provider';
import { useOwnPageTitle } from '@/hooks/use-page-title';
import type { EditorPanelChrome } from '@/components/weldagent/work/panel-chrome';

/** What the header says about the deck's changes. */
export type DeckStatus = 'saved' | 'saving' | 'failed' | 'reconnecting' | 'offline-pending' | 'view-only';

/** The bar above the editor: the deck's name (renamed in place), its status, and whatever else goes on the right. */
export function DeckHeader({
  name,
  canRename,
  onRename,
  status,
  start,
  menus,
  panel,
  children,
}: Readonly<{
  name: string;
  canRename: boolean;
  onRename: (name: string) => void;
  status: DeckStatus;
  /** Right of the name (the star and move controls). */
  start?: ReactNode;
  /** The editor's menus (File … Arrange), first on the right, before the other buttons; they scroll when the window is too narrow for them. */
  menus?: ReactNode;
  /** In a panel beside a chat: its lead in place of the back chevron, its buttons last, no menus. */
  panel?: EditorPanelChrome;
  children?: ReactNode;
}>) {
  const { t } = useI18n();
  const preview = usePreviewMode();
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  // The browser tab is named after the deck while it is open.
  const heading = name.trim() || t.weldslides.home.untitled;
  useOwnPageTitle(panel ? null : `${heading} · WeldSlides · WeldSuite`);

  const commit = (next: string) => {
    const trimmed = next.trim() || t.weldslides.home.untitled;
    setDraft(trimmed);
    if (canRename && trimmed !== name) onRename(trimmed);
  };

  return (
    <div className="flex h-[53px] shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-3 md:px-4">
      <div className="flex min-w-32 flex-1 items-center gap-1">
        {panel?.lead ?? (
          <Button variant="ghost" size="icon" className="size-[30px] shrink-0 text-muted-foreground" asChild>
            <Link to={preview ? '/preview/weldslides' : '/weldslides'} aria-label={t.weldslides.home.backHome} title={t.weldslides.home.backHome}>
              <ChevronLeft className="!size-[18px]" />
            </Link>
          </Button>
        )}
        {/* The visible name is an input, so the page's h1 is for assistive technology. */}
        <h1 className="sr-only">{heading}</h1>
        <input
          value={draft}
          readOnly={!canRename}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            // Enter keeps the name, Escape puts the old one back (after the
            // re-render, so the blur saves nothing).
            if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
            e.preventDefault();
            if (e.key === 'Escape') setDraft(name);
            const input = e.currentTarget;
            requestAnimationFrame(() => input.blur());
          }}
          aria-label={t.weldslides.home.rename}
          className="h-7 min-w-0 max-w-md flex-1 text-ellipsis rounded px-1 text-[15px] font-medium leading-6 text-foreground outline-none hover:bg-muted focus:bg-muted"
        />
        {start}
        <StatusLabel status={status} />
      </div>
      {/* The menus come first on the right, before the buttons. On a narrow window they scroll; the name keeps some room. */}
      <div className="flex min-w-0 items-center gap-2">
        {menus && !panel && <div className="flex min-w-0 items-center overflow-x-auto py-1 [scrollbar-width:none]">{menus}</div>}
        <div className="flex shrink-0 items-center gap-2">
          {children}
          {panel?.actions}
        </div>
      </div>
    </div>
  );
}

function StatusLabel({ status }: { status: DeckStatus }) {
  const { t } = useI18n();
  const te = t.weldslides.editor;
  // Saved and saving are routine and not shown; only what needs attention is.
  if (status === 'saved' || status === 'saving') return null;
  const label = {
    failed: te.notSaved,
    reconnecting: te.reconnecting,
    'offline-pending': te.offlinePending,
    'view-only': te.viewOnly,
  }[status];
  const warn = status === 'failed' || status === 'offline-pending';
  let icon = <Eye className="size-3.5" />;
  if (status === 'reconnecting') icon = <Loader2 className="size-3.5 animate-spin" />;
  else if (status === 'failed') icon = <AlertCircle className="size-3.5" />;
  else if (status === 'offline-pending') icon = <CloudOff className="size-3.5" />;
  return (
    <span className={`ml-2 flex min-w-0 items-center gap-1 truncate text-xs ${warn ? 'text-destructive' : 'text-muted-foreground'}`} aria-live="polite">
      {icon}
      {label}
    </span>
  );
}

/** Shown instead of the editor when the deck cannot be opened. */
export function MissingDeck({ message }: { message: string }) {
  const { t } = useI18n();
  const preview = usePreviewMode();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
      <p>{message}</p>
      <Link to={preview ? '/preview/weldslides' : '/weldslides'} className="text-sm text-primary underline">
        {t.weldslides.home.backHome}
      </Link>
    </div>
  );
}
