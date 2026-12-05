import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Maximize, Minimize, MonitorPlay, MousePointer2, QrCode, Square, X } from 'lucide-react';
import type { Presentation } from '@weldsuite/slides-engine';
import { SlideshowPlayer, type SlideshowHandle } from '@weldsuite/slides-renderer';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@weldsuite/ui/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { JoinPanel } from './join-panel';
import { presenterPath } from './open-windows';
import { fractionIn, rendererLabels } from './present-helpers';
import { useDeckSource } from './use-deck-source';
import { usePresentSession } from './use-present-session';
import { useShowLive } from './use-show-live';
import { pollViewsForSlide } from './poll-views';
import { useShow } from '@/hooks/queries/use-presentation-show-queries';

interface SlideshowProps {
  presentationId: string;
  presentation: Presentation;
  revision: number;
  /** Slide to start on (a link's `?slide=`). */
  startSlide?: string | null;
  /** A running show to follow poll state of (a link's `?show=`). */
  showId?: string | null;
  /** The first click asks for full screen (the window was placed on the second display). */
  fullscreenOnClick?: boolean;
}

const TOOLBAR_IDLE_MS = 2500;

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
}

/**
 * The full-screen slideshow: one window of the pair (with the presenter
 * view), working alone as well. Position, black and white screen, laser
 * pointer and the join panel stay in step with the other window.
 */
export function Slideshow({ presentationId, presentation, revision, startSlide, showId: initialShowId, fullscreenOnClick }: Readonly<SlideshowProps>) {
  const { t, format } = useI18n();
  const p = t.weldslidesPresent;
  const navigate = useNavigate();
  const resolveSrc = useDeckSource();
  const handle = useRef<SlideshowHandle>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState('');
  const [laserMode, setLaserMode] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [toolbarVisible, setToolbarVisible] = useState(true);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wantFullscreen = useRef(!!fullscreenOnClick);

  const initial = useMemo(() => {
    const slides = presentation.slides();
    const asked = startSlide ? slides.find((s) => s.id === startSlide) : undefined;
    const first = asked ?? slides.find((s) => !s.hidden) ?? slides[0];
    return first ? { slideId: first.id, step: 0 } : null;
  }, [presentation, startSlide]);

  const session = usePresentSession({ presentationId, role: 'present', initial, showId: initialShowId });
  const { position, screen, laser, ended, navigate: move, setScreen, setLaser, setJoinOpen, joinOpen } = session;
  const showQuery = useShow(session.showId);
  const live = useShowLive(session.showId);
  const labels = useMemo(() => rendererLabels(p, format), [p, format]);

  const pollViews = useMemo(
    () => (position && showQuery.data ? pollViewsForSlide(presentation, position.slideId, showQuery.data.polls, live.state.pollStates, live.state.results) : undefined),
    [presentation, position, showQuery.data, live.state.pollStates, live.state.results],
  );

  const exit = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    if (window.opener) window.close();
    // Still here (not opened by a script, or the browser kept it): back to the deck.
    void navigate({ to: '/weldslides/$presentationId', params: { presentationId } });
  }, [navigate, presentationId]);

  const toggleFullscreen = useCallback(() => {
    const root = document.documentElement;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    // The document element, not the stage: the join panel and dialogs live outside it.
    else void root.requestFullscreen?.().catch(() => undefined);
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleLaser = useCallback(() => {
    setLaserMode((on) => {
      if (on) setLaser(null);
      return !on;
    });
  }, [setLaser]);

  // Keys of the slideshow itself; the player has the navigation ones. Capture phase, so the join panel takes Escape first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (e.key === 'Escape' && joinOpen) {
        e.stopImmediatePropagation();
        setJoinOpen(false);
        return;
      }
      switch (e.key.toLowerCase()) {
        case 'b':
        case '.':
          setScreen(screen === 'black' ? 'none' : 'black');
          break;
        case 'w':
        case ',':
          setScreen(screen === 'white' ? 'none' : 'white');
          break;
        case 'l':
          toggleLaser();
          break;
        case 'f':
          toggleFullscreen();
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [joinOpen, screen, setJoinOpen, setScreen, toggleFullscreen, toggleLaser]);

  const showToolbar = useCallback(() => {
    setToolbarVisible(true);
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => setToolbarVisible(false), TOOLBAR_IDLE_MS);
  }, []);
  useEffect(() => {
    showToolbar();
    return () => {
      if (idle.current) clearTimeout(idle.current);
    };
  }, [showToolbar]);

  const onPointerMove = (e: React.PointerEvent) => {
    showToolbar();
    if (!laserMode || !layerRef.current) return;
    const f = fractionIn(layerRef.current.getBoundingClientRect(), e.clientX, e.clientY);
    if (f) setLaser(f);
  };

  const onPointerDown = () => {
    if (wantFullscreen.current) {
      wantFullscreen.current = false;
      toggleFullscreen();
    }
  };

  if (!initial || !position) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black text-white">
        <p>{p.common.empty}</p>
      </div>
    );
  }

  return (
    <div
      className={cn('fixed inset-0 z-50 overflow-hidden bg-black text-white', laserMode && 'cursor-none')}
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      role="application"
      aria-label={p.slideshow.label}
      aria-roledescription={p.slideshow.label}
    >
      <SlideshowPlayer
        presentation={presentation}
        version={revision}
        position={position}
        onPositionChange={(next) => move(next)}
        onEnd={exit}
        onExit={exit}
        resolveSrc={resolveSrc}
        pollResults={pollViews}
        pollLabels={labels.poll}
        mediaLabels={labels.media}
        slideLabel={(number) => format(p.common.slide, { number })}
        onJumpBuffer={setTyped}
        handle={handle}
        className="absolute inset-0"
      >
        <div ref={layerRef} className="pointer-events-none absolute inset-0" aria-hidden>
          {laser ? (
            <span
              className="absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500/90 shadow-[0_0_14px_6px_rgba(239,68,68,0.6)]"
              style={{ left: `${laser.x * 100}%`, top: `${laser.y * 100}%` }}
            />
          ) : null}
        </div>
      </SlideshowPlayer>

      {typed ? (
        <div className="pointer-events-none absolute left-1/2 top-6 -translate-x-1/2 rounded-lg bg-black/80 px-4 py-2 text-lg font-medium" role="status">
          {format(p.slideshow.jumpTo, { number: typed })}
          <span className="ml-3 text-sm text-white/60">{p.slideshow.jumpToHint}</span>
        </div>
      ) : null}

      {screen !== 'none' ? (
        <button
          type="button"
          className={cn('absolute inset-0 z-30 cursor-default', screen === 'black' ? 'bg-black' : 'bg-white')}
          onClick={() => setScreen('none')}
          aria-label={p.slideshow.screenCovered}
        />
      ) : null}

      {ended ? (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-black/90" role="alertdialog" aria-label={p.slideshow.ended}>
          <h2 className="text-2xl font-semibold">{p.slideshow.ended}</h2>
          <p className="text-white/70">{p.slideshow.endedBody}</p>
          <Button variant="secondary" onClick={exit}>
            {p.common.close}
          </Button>
        </div>
      ) : null}

      <div
        role="toolbar"
        aria-label={p.slideshow.toolbar}
        className={cn(
          'absolute bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/75 p-1 text-white shadow-lg ring-1 ring-white/15 transition-opacity motion-reduce:transition-none',
          toolbarVisible ? 'opacity-100' : 'opacity-0 focus-within:opacity-100',
        )}
        onFocus={() => setToolbarVisible(true)}
      >
        <ToolButton label={p.slideshow.previous} onClick={() => handle.current?.prev()}>
          <ChevronLeft className="size-4" />
        </ToolButton>
        <ToolButton label={p.slideshow.next} onClick={() => handle.current?.next()}>
          <ChevronRight className="size-4" />
        </ToolButton>
        <ToolButton label={p.slideshow.blackScreen} onClick={() => setScreen('black')}>
          <Square className="size-4 fill-current" />
        </ToolButton>
        <ToolButton label={laserMode ? p.slideshow.laserPointerOff : p.slideshow.laserPointer} pressed={laserMode} onClick={toggleLaser}>
          <MousePointer2 className="size-4" />
        </ToolButton>
        <ToolButton label={p.slideshow.join} pressed={joinOpen} onClick={() => setJoinOpen(!joinOpen)}>
          <QrCode className="size-4" />
        </ToolButton>
        <ToolButton
          label={p.slideshow.presenterView}
          onClick={() => {
            window.open(presenterPath(presentationId, { show: session.showId ?? undefined }), `weldslides-presenter-${presentationId}`, 'popup=yes,width=1200,height=800');
          }}
        >
          <MonitorPlay className="size-4" />
        </ToolButton>
        <ToolButton label={fullscreen ? p.slideshow.exitFullscreen : p.slideshow.fullscreen} onClick={toggleFullscreen}>
          {fullscreen ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
        </ToolButton>
        <ToolButton label={p.slideshow.exit} onClick={exit}>
          <X className="size-4" />
        </ToolButton>
      </div>

      <JoinPanel session={session} />
    </div>
  );
}

function ToolButton({ label, onClick, pressed, children }: Readonly<{ label: string; onClick: () => void; pressed?: boolean; children: React.ReactNode }>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn('size-9 rounded-full text-white hover:bg-white/15 hover:text-white', pressed && 'bg-white/20')}
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
    >
      {children}
    </Button>
  );
}
