import { lazy, Suspense, useMemo, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, ChevronLeft, ChevronRight, Lock, Maximize2, MessageSquare, X } from 'lucide-react';
import type { WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { Button } from '@weldsuite/ui/components/button';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { AppIcon } from '@/components/app-icon';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { toPublicPath } from '@/lib/workspace-url-rewrite';
import { fill } from '../visuals/fill';
import type { EditorPanelChrome } from './panel-chrome';
import { WorkLead } from './work-lead';
import { useWork, type WorkContextValue } from './work-context';
import { useWorkItem, WORK_APP, workPath } from './work-item';
import { getWorkStrings, workName } from './work-text';

// The editors are large: they load when the first piece of work opens.
const LiveSheet = lazy(() => import('@/app/weldsheets/sheet/live-sheet').then((m) => ({ default: m.LiveSheet })));
const LiveDeck = lazy(() => import('@/app/weldslides/deck/live-deck').then((m) => ({ default: m.LiveDeck })));
const LiveBoard = lazy(() => import('@/app/weldboard/board/live-board').then((m) => ({ default: m.LiveBoard })));

const ICON_BUTTON = 'size-8 shrink-0 text-muted-foreground';

function Header({ chrome, name }: Readonly<{ chrome: EditorPanelChrome; name: string }>) {
  return (
    <div className="flex h-[53px] shrink-0 items-center justify-between gap-3 border-b px-3 md:px-4">
      <div className="flex min-w-0 items-center gap-2">
        {chrome.lead}
        <span className="truncate text-[15px] font-medium">{name}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1">{chrome.actions}</div>
    </div>
  );
}

function PanelSkeleton({ chrome, name }: Readonly<{ chrome: EditorPanelChrome; name: string }>) {
  return (
    <div className="flex h-full flex-col" aria-busy="true">
      <Header chrome={chrome} name={name} />
      <div className="space-y-2 p-4">
        {['a', 'b', 'c', 'd', 'e', 'f'].map((key) => (
          <Skeleton key={key} className="h-6 w-full" />
        ))}
      </div>
    </div>
  );
}

function Editor({ work, chrome }: Readonly<{ work: WorkVisual; chrome: EditorPanelChrome }>) {
  switch (work.kind) {
    case 'sheet':
      return <LiveSheet key={work.id} sheetId={work.id} panel={chrome} />;
    case 'presentation':
      return <LiveDeck key={work.id} deckId={work.id} panel={chrome} />;
    default:
      return <LiveBoard key={work.id} boardId={work.id} panel={chrome} />;
  }
}

/** On a phone: what the agent found, one place at a time, under the work. */
function StepStrip({ context, open }: Readonly<{ context: WorkContextValue; open: WorkVisual }>) {
  const t = getWorkStrings();
  const points = open.points ?? [];
  const point = points[context.step];
  const line = point?.label ?? open.finding;
  if (!line) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-t bg-background px-3 py-2.5">
      <p className="min-w-0 flex-1 text-[13px]" aria-live="polite">
        {line}
      </p>
      {points.length > 1 && (
        <div className="flex shrink-0 items-center gap-0.5">
          <span className="mr-1 text-xs tabular-nums text-muted-foreground">
            {fill(t.step, { step: context.step + 1, total: points.length })}
          </span>
          <Button variant="ghost" size="icon" className="size-9" disabled={context.step === 0} onClick={() => context.goToStep(context.step - 1)} aria-label={t.previous}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-9"
            disabled={context.step >= points.length - 1}
            onClick={() => context.goToStep(context.step + 1)}
            aria-label={t.next}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}
    </div>
  );
}

interface WorkPanelProps {
  backLabel?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * The work open next to the chat, live: the spreadsheet, presentation or board
 * itself, worked in as on its own page. Fills its container; on a phone it
 * covers the chat until it is closed. `backLabel` puts a way back before the
 * name, for the work that covers the page beside the Agent drawer.
 */
export function WorkPanel(props: Readonly<WorkPanelProps>) {
  const context = useWork();
  if (!context?.open) return null;
  return <OpenWork {...props} context={context} open={context.open} />;
}

function OpenWork({ backLabel, className, style, context, open }: Readonly<WorkPanelProps & { context: WorkContextValue; open: WorkVisual }>) {
  const t = getWorkStrings();
  const isMobile = useIsMobile();
  const item = useWorkItem(open.kind, open.id);
  const { close, mode, setMode } = context;
  const name = item.name ?? workName(open);
  const back = isMobile ? t.back : backLabel;

  const chrome = useMemo<EditorPanelChrome>(() => {
    const full = mode === 'full';
    return {
      asks: full,
      lead: back ? (
        <Button variant="ghost" size={isMobile ? 'icon' : 'sm'} className="h-8 shrink-0 gap-1 px-1.5 text-muted-foreground" onClick={close} aria-label={back} title={back}>
          <ChevronLeft className="!size-[18px]" />
          {!isMobile && <span className="max-w-40 truncate">{back}</span>}
        </Button>
      ) : (
        <span aria-hidden="true" className="mr-1 shrink-0">
          <AppIcon icon={WORK_APP[open.kind].code} className="size-6" />
        </span>
      ),
      actions: isMobile ? null : (
        <div className="flex items-center">
          <Button variant="ghost" size="icon" className={ICON_BUTTON} asChild>
            <a href={toPublicPath(workPath(open.kind, open.id))} target="_blank" rel="noopener noreferrer" aria-label={t.onPage} title={t.onPage}>
              <ArrowUpRight className="size-4" />
            </a>
          </Button>
          {full ? (
            <Button variant="outline" size="sm" className="ml-1 h-8 gap-1.5 px-2.5" onClick={() => setMode('side')}>
              <MessageSquare className="size-4" />
              {t.showChat}
            </Button>
          ) : (
            <Button variant="ghost" size="icon" className={ICON_BUTTON} onClick={() => setMode('full')} aria-label={t.full} title={t.full}>
              <Maximize2 className="size-4" />
            </Button>
          )}
          <Button variant="ghost" size="icon" className={ICON_BUTTON} onClick={close} aria-label={fill(t.close, { name })} title={fill(t.close, { name })}>
            <X className="size-4" />
          </Button>
        </div>
      ),
    };
  }, [open, mode, back, isMobile, close, setMode, name, t]);

  const panel = (
    <section
      aria-label={t.panel}
      data-mobile-fullscreen-panel={isMobile ? '' : undefined}
      data-testid="work-panel"
      className={cn(
        'relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-background',
        isMobile ? 'fixed inset-0 z-50 animate-in slide-in-from-bottom-10 fade-in-0 duration-200' : 'animate-in fade-in-0 duration-200',
        className,
      )}
      style={style}
    >
      <div className="min-h-0 flex-1">
        {item.status === 'missing' ? (
          <div className="flex h-full flex-col">
            <Header chrome={chrome} name={name} />
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
              <Lock className="size-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-medium">{t.missingTitle}</p>
              <p className="text-sm text-muted-foreground">{fill(t.missing, { name })}</p>
            </div>
          </div>
        ) : (
          <Suspense fallback={<PanelSkeleton chrome={chrome} name={name} />}>
            {/* An editor names its page's trail. Here it is no page, and Home around it has no trail at all. */}
            <BreadcrumbProvider>
              <Editor work={open} chrome={chrome} />
            </BreadcrumbProvider>
          </Suspense>
        )}
      </div>
      {isMobile && <StepStrip context={context} open={open} />}
      {!isMobile && mode === 'full' && item.status !== 'missing' && <WorkLead key={`${open.kind}:${open.id}`} context={context} open={open} />}
    </section>
  );
  // On a phone over the whole app, its header too: out of the page's own layers.
  return isMobile ? createPortal(panel, document.body) : panel;
}
