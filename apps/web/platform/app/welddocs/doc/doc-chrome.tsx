import { useEffect, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { AlertCircle, ChevronLeft, CloudOff, Eye, Loader2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useI18n } from '@/lib/i18n/provider';
import { useOwnPageTitle } from '@/hooks/use-page-title';

/** What the header says about the document's changes. */
export type DocStatus = 'saved' | 'saving' | 'failed' | 'reconnecting' | 'offline-pending' | 'view-only';

/** An app that has the editor in a page of its own: its name in the browser tab, and where the back button goes. */
export interface DocHost {
  app: string;
  back: { to: string; label: string };
}

/** The bar above the editor: the document's name (renamed in place), its status, and whatever else goes on the right. */
export function DocHeader({
  name,
  canRename,
  onRename,
  status,
  host,
  menus,
  children,
}: Readonly<{
  name: string;
  canRename: boolean;
  onRename: (name: string) => void;
  status: DocStatus;
  /** Default: WeldDocs and its list of documents. */
  host?: DocHost;
  /** The editor's menus (File … Help), first on the right, before the other buttons; on a narrow window they get a row of their own below the name. */
  menus?: ReactNode;
  children?: ReactNode;
}>) {
  const { t } = useI18n();
  const preview = usePreviewMode();
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  // The browser tab is named after the document while it is open.
  const heading = name.trim() || t.welddocs.home.untitled;
  useOwnPageTitle(`${heading} · ${host?.app ?? 'WeldDocs'} · WeldSuite`);
  const back = host?.back ?? { to: preview ? '/preview/welddocs' : '/welddocs', label: t.welddocs.home.backHome };

  const commit = (next: string) => {
    const trimmed = next.trim() || t.welddocs.home.untitled;
    setDraft(trimmed);
    if (canRename && trimmed !== name) onRename(trimmed);
  };

  // The editors' header row (WeldBoard, WeldSign): back chevron and name on the left, the menus and actions on the right.
  // Where these do not fit side by side (a phone, a narrow window) the menus go on a second row, so none is hidden.
  // `/editor` is the editor's own width (DocEditor), not the window's.
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-border bg-background px-3 @5xl/editor:h-[53px] @5xl/editor:flex-nowrap md:px-4">
      <div className="flex h-[52px] min-w-0 flex-1 items-center gap-1 @5xl/editor:min-w-32">
        <Button variant="ghost" size="icon" className="size-[30px] shrink-0 text-muted-foreground" asChild>
          <Link to={back.to} aria-label={back.label} title={back.label}>
            <ChevronLeft className="!size-[18px]" />
          </Link>
        </Button>
        {/* The visible name is an input, so the page's h1 is for assistive technology. */}
        <h1 className="sr-only">{heading}</h1>
        <input
          value={draft}
          readOnly={!canRename}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            // Enter keeps the name, Escape puts the old one back; either way the keyboard goes back to the page.
            if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
            e.preventDefault();
            if (e.key === 'Escape') setDraft(name);
            const input = e.currentTarget;
            requestAnimationFrame(() => {
              input.blur();
              document.querySelector<HTMLTextAreaElement>('textarea[data-doc-input]')?.focus({ preventScroll: true });
            });
          }}
          aria-label={t.welddocs.home.rename}
          // A name too long for the row ends in "…" (while it is not being edited).
          className="h-7 min-w-0 max-w-md flex-1 text-ellipsis rounded px-1 text-[15px] font-medium leading-6 text-foreground outline-none hover:bg-muted focus:bg-muted"
        />
        <StatusLabel status={status} />
      </div>
      {/* The menus come first on the right, before the buttons; on their own row they wrap in a language with long names. */}
      {menus && <div className="order-last -mx-1 flex min-w-0 basis-full items-center pb-1.5 @5xl/editor:order-none @5xl/editor:mx-0 @5xl/editor:shrink-0 @5xl/editor:basis-auto @5xl/editor:pb-0">{menus}</div>}
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function StatusLabel({ status }: { status: DocStatus }) {
  const { t } = useI18n();
  const te = t.welddocs.editor;
  // Saved and saving are routine and not shown, as in the other editors; only what needs attention is.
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

/** Shown instead of the editor when the document cannot be opened. */
export function MissingDoc({ message }: { message: string }) {
  const { t } = useI18n();
  const preview = usePreviewMode();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
      <p>{message}</p>
      <Link to={preview ? '/preview/welddocs' : '/welddocs'} className="text-sm text-primary underline">
        {t.welddocs.home.backHome}
      </Link>
    </div>
  );
}
