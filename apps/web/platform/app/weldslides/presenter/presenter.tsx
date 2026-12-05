import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, MonitorPlay, Pause, Play, QrCode, RotateCcw } from 'lucide-react';
import type { Presentation } from '@weldsuite/slides-engine';
import { nextPosition, prevPosition, SlidePreview, useDeckModel, type ShowPos } from '@weldsuite/slides-renderer';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { cn } from '@weldsuite/ui/lib/utils';
import { useShow } from '@/hooks/queries/use-presentation-show-queries';
import { useI18n } from '@/lib/i18n/provider';
import { canPlaceOnSecondScreen, openSlideshow } from '../present/open-windows';
import { formatElapsed, rendererLabels, slideNotes } from '../present/present-helpers';
import { useDeckSource } from '../present/use-deck-source';
import { usePresentSession } from '../present/use-present-session';
import { useShowLive } from '../present/use-show-live';
import { PollPanel } from './poll-panel';

interface Props {
  presentationId: string;
  presentation: Presentation;
  revision: number;
  startSlide?: string | null;
  showId?: string | null;
}

function isTyping(target: EventTarget | null): boolean {
  return !!(target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
}

/** The presenter's window: notes, the slide now and the next build, a timer, the slide picker and the polls. */
export function Presenter({ presentationId, presentation, revision, startSlide, showId: initialShowId }: Readonly<Props>) {
  const { t, format, language } = useI18n();
  const p = t.weldslidesPresent;
  const pp = p.presenter;
  const resolveSrc = useDeckSource();
  const model = useDeckModel(presentation, revision);
  const labels = useMemo(() => rendererLabels(p, format), [p, format]);

  const initial = useMemo(() => {
    const slides = presentation.slides();
    const first = (startSlide ? slides.find((s) => s.id === startSlide) : undefined) ?? slides.find((s) => !s.hidden) ?? slides[0];
    return first ? { slideId: first.id, step: 0 } : null;
  }, [presentation, startSlide]);

  const session = usePresentSession({ presentationId, role: 'presenter', initial, showId: initialShowId });
  const { position, screen, setScreen, navigate, showId, ended } = session;
  const show = useShow(showId);
  const live = useShowLive(showId);

  const [notice, setNotice] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endFailed, setEndFailed] = useState(false);
  const placeable = useMemo(canPlaceOnSecondScreen, []);

  const go = useCallback(
    (to: ShowPos | null) => {
      if (to) navigate(to);
    },
    [navigate],
  );
  const next = position ? nextPosition(model.slides, position) : null;
  const prev = position ? prevPosition(model.slides, position) : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (!position) return;
      // Buttons and links keep Space for themselves.
      const onControl = !!(e.target as HTMLElement | null)?.closest?.('button, a, [role="button"]');
      switch (e.key) {
        case 'ArrowRight':
        case 'ArrowDown':
        case 'PageDown':
          go(nextPosition(model.slides, position));
          break;
        case ' ':
          if (onControl) return;
          go(nextPosition(model.slides, position));
          break;
        case 'ArrowLeft':
        case 'ArrowUp':
        case 'PageUp':
          go(prevPosition(model.slides, position));
          break;
        case 'Home': {
          const first = model.slides.find((s) => !s.hidden) ?? model.slides[0];
          if (first) go({ slideId: first.id, step: 0 });
          break;
        }
        case 'b':
          setScreen(screen === 'black' ? 'none' : 'black');
          break;
        case 'w':
          setScreen(screen === 'white' ? 'none' : 'white');
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, model.slides, position, screen, setScreen]);

  // Timer and clock.
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const last = useRef(Date.now());
  useEffect(() => {
    last.current = Date.now();
    const id = setInterval(() => {
      const at = Date.now();
      if (running) setElapsed((e) => e + (at - last.current) / 1000);
      last.current = at;
      setNow(new Date());
    }, 500);
    return () => clearInterval(id);
  }, [running]);
  const clock = useMemo(() => new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(now), [language, now]);

  const open = async (second: boolean) => {
    setNotice(null);
    const result = await openSlideshow(presentationId, { show: showId ?? undefined, slide: position?.slideId }, second);
    if (!result.ok) setNotice(pp.popupBlocked);
    else if (result.denied) setNotice(pp.screenDetailsDenied);
    else if (!second) setNotice(pp.dragHint);
  };

  const letPeopleJoin = async () => {
    try {
      await session.startAudienceShow();
      session.setJoinOpen(true);
    } catch {
      setNotice(p.join.startFailed);
    }
  };

  const endShow = async () => {
    setEnding(true);
    setEndFailed(false);
    try {
      await session.end();
      setConfirmEnd(false);
    } catch {
      setEndFailed(true);
    } finally {
      setEnding(false);
    }
  };

  if (!position) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background">
        <p className="text-muted-foreground">{p.common.empty}</p>
      </div>
    );
  }

  const slideNumber = model.slides.findIndex((s) => s.id === position.slideId) + 1;
  const current = model.slides[slideNumber - 1];
  const notes = slideNotes(presentation, position.slideId);
  const stepsLabel = current && current.steps > 0 ? format(pp.step, { step: position.step, steps: current.steps }) : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
        <h1 className="text-base font-semibold">{pp.title}</h1>
        <span className="text-sm text-muted-foreground" aria-live="polite">
          {format(p.common.slideOfTotal, { number: slideNumber, total: model.slides.length })}
          {stepsLabel ? ` · ${stepsLabel}` : ''}
        </span>
        {showId ? <Badge variant={live.state.connected ? 'default' : 'secondary'}>{live.state.connected ? pp.connected : pp.disconnected}</Badge> : null}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1" role="group" aria-label={pp.timer}>
            <span className="font-mono text-lg tabular-nums" role="timer" aria-label={pp.timer}>
              {formatElapsed(elapsed)}
            </span>
            <Button variant="ghost" size="icon" className="size-8" onClick={() => setRunning((r) => !r)} aria-label={running ? pp.pauseTimer : pp.startTimer}>
              {running ? <Pause className="size-4" /> : <Play className="size-4" />}
            </Button>
            <Button variant="ghost" size="icon" className="size-8" onClick={() => setElapsed(0)} aria-label={pp.resetTimer}>
              <RotateCcw className="size-4" />
            </Button>
          </div>
          <span className="text-sm text-muted-foreground" aria-label={pp.clock}>
            {clock}
          </span>
          <Button variant="outline" size="sm" onClick={() => void open(false)}>
            <MonitorPlay className="size-4" />
            {pp.openSlideshow}
          </Button>
          {placeable ? (
            <Button variant="outline" size="sm" onClick={() => void open(true)} title={pp.openOnSecondScreenHint}>
              {pp.openOnSecondScreen}
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => void letPeopleJoin()}>
            <QrCode className="size-4" />
            {pp.startAudience}
          </Button>
          {ended ? (
            showId ? (
              <Button asChild size="sm">
                <Link to="/weldslides/$presentationId/shows/$showId" params={{ presentationId, showId }}>
                  {pp.viewResults}
                </Link>
              </Button>
            ) : null
          ) : (
            <Button variant="destructive" size="sm" onClick={() => setConfirmEnd(true)}>
              {pp.endShow}
            </Button>
          )}
        </div>
      </header>

      {notice ? <ErrorBanner error={notice} onDismiss={() => setNotice(null)} className="m-2" /> : null}
      {ended ? (
        <p className="border-b bg-muted px-4 py-2 text-sm" role="status">
          {pp.ended}
        </p>
      ) : null}

      <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:overflow-hidden">
        <section className="flex min-h-0 flex-col gap-3 lg:overflow-y-auto" aria-label={pp.current}>
          <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div>
              <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{pp.current}</h2>
              <div className={cn('overflow-hidden rounded-lg border bg-muted', screen !== 'none' && 'ring-2 ring-primary')}>
                <SlidePreview model={model} slideId={position.slideId} step={position.step} resolveSrc={resolveSrc} label={format(p.common.slide, { number: slideNumber })} />
              </div>
              {screen !== 'none' ? (
                <Button variant="secondary" size="sm" className="mt-2" onClick={() => setScreen('none')}>
                  {pp.resume}
                </Button>
              ) : null}
            </div>
            <div>
              <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{pp.next}</h2>
              {next ? (
                <div className="overflow-hidden rounded-lg border bg-muted">
                  <SlidePreview model={model} slideId={next.slideId} step={next.step} resolveSrc={resolveSrc} />
                </div>
              ) : (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{pp.lastSlide}</p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={!prev} onClick={() => go(prev)}>
              <ChevronLeft className="size-4" />
              {pp.goPrevious}
            </Button>
            <Button size="sm" disabled={!next} onClick={() => go(next)}>
              {pp.goNext}
              <ChevronRight className="size-4" />
            </Button>
            <Button variant="outline" size="sm" aria-pressed={screen === 'black'} onClick={() => setScreen(screen === 'black' ? 'none' : 'black')}>
              {pp.blackScreen}
            </Button>
            <Button variant="outline" size="sm" aria-pressed={screen === 'white'} onClick={() => setScreen(screen === 'white' ? 'none' : 'white')}>
              {pp.whiteScreen}
            </Button>
          </div>
          <div>
            <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{pp.slides}</h2>
            <ol className="flex gap-2 overflow-x-auto pb-2" aria-label={pp.slidePicker}>
              {model.slides.map((s, i) => (
                <li key={s.id} className="shrink-0 [contain-intrinsic-size:auto_96px] [content-visibility:auto]">
                  <button
                    type="button"
                    onClick={() => navigate({ slideId: s.id, step: 0 })}
                    aria-label={format(p.common.slide, { number: i + 1 })}
                    aria-current={s.id === position.slideId ? 'true' : undefined}
                    className={cn(
                      'block overflow-hidden rounded-md border-2 focus-visible:outline-2 focus-visible:outline-ring',
                      s.id === position.slideId ? 'border-primary' : 'border-transparent opacity-80 hover:opacity-100',
                      s.hidden && 'opacity-50',
                    )}
                  >
                    <SlidePreview model={model} slideId={s.id} step={s.steps} width={128} resolveSrc={resolveSrc} />
                    <span className="block bg-muted px-1 text-center text-xs tabular-nums">{i + 1}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
          <section aria-label={pp.notes}>
            <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{pp.notes}</h2>
            {notes ? <p className="whitespace-pre-wrap text-lg leading-relaxed">{notes}</p> : <p className="text-sm text-muted-foreground">{pp.noNotes}</p>}
          </section>
          <section aria-label={pp.polls}>
            <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{pp.polls}</h2>
            {show.data ? (
              <PollPanel presentation={presentation} slideId={position.slideId} show={show.data} live={live.state} dispatch={live.dispatch} labels={labels.poll} />
            ) : (
              <p className="text-sm text-muted-foreground">{pp.noPolls}</p>
            )}
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmEnd}
        onOpenChange={setConfirmEnd}
        title={pp.endTitle}
        description={
          <>
            {pp.endBody}
            {endFailed ? <ErrorBanner error={pp.endFailed} className="mt-3" /> : null}
          </>
        }
        confirmLabel={ending ? pp.ending : pp.endShow}
        variant="destructive"
        loading={ending}
        onConfirm={endShow}
      />
    </div>
  );
}
