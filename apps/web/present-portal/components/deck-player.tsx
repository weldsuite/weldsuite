import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { useAnnouncer } from '@/components/announcer'
import { usePortal } from '@/components/portal-context'
import { SlideStage } from '@/components/slide-stage'
import { canAdvance, keyIndex, stepIndex, swipeDelta } from '@/lib/deck-nav'
import type { LoadedDeck } from '@/lib/deck'
import type { PlayOptions } from '@/lib/embed-options'

interface DeckPlayerProps {
  deck: LoadedDeck
  title: string
  options: PlayOptions
  /** Minimal chrome for an iframe: no heading, no slide picker. */
  embed: boolean
  resolveSrc: (src: string) => string | null
}

/** Whether the page's own elements, not the deck, own this key press. */
function isFormTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName))
}

/**
 * A published deck, slide by slide: arrow, Page, Home and End keys, swipes,
 * the buttons, or on its own after `delay` seconds (looping when asked).
 */
export function DeckPlayer({ deck, title, options, embed, resolveSrc }: Readonly<DeckPlayerProps>) {
  const { t, fill } = usePortal()
  const { announce, region } = useAnnouncer()
  const total = deck.slides.length
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(options.autoplay && total > 1)
  const touch = useRef<{ x: number; y: number; at: number } | null>(null)
  const first = useRef(true)

  // Asked to reduce motion, a deck does not start moving on its own; the person can still press play.
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setPlaying(false)
  }, [])

  const go = useCallback((next: number) => setIndex(Math.max(0, Math.min(total - 1, next))), [total])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || isFormTarget(event.target)) return
      const next = keyIndex(event.key, index, total, options.loop)
      if (next === null) return
      event.preventDefault()
      go(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, index, total, options.loop])

  useEffect(() => {
    if (!playing) return
    if (!canAdvance(index, total, options.loop)) {
      setPlaying(false)
      return
    }
    const timer = setTimeout(() => setIndex((i) => stepIndex(i, total, 1, options.loop)), options.delay * 1000)
    return () => clearTimeout(timer)
  }, [playing, index, total, options.loop, options.delay])

  const slide = deck.slides[index]
  // A slide read out on every tick of autoplay would never let a listener finish a sentence; announce only when a person moves.
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (!playing && slide) announce(fill(t.published.slideChanged, { number: slide.number, total, title: slide.title || t.published.untitledSlide }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index])

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') return
    touch.current = { x: event.clientX, y: event.clientY, at: Date.now() }
  }
  const onPointerUp = (event: PointerEvent) => {
    const start = touch.current
    touch.current = null
    if (!start) return
    const delta = swipeDelta({ dx: event.clientX - start.x, dy: event.clientY - start.y, ms: Date.now() - start.at })
    if (delta) setIndex((i) => stepIndex(i, total, delta, options.loop))
  }

  if (total === 0) return <p className="p-6 text-center text-sm text-muted-foreground">{t.published.emptyDeck}</p>

  const counter = fill(t.published.slideOf, { number: index + 1, total })
  return (
    <div className={embed ? 'flex h-dvh flex-col bg-neutral-100 dark:bg-neutral-900' : 'mx-auto flex min-h-dvh w-full max-w-5xl flex-col gap-3 p-3 sm:p-6'}>
      {region}
      {embed ? <h1 className="sr-only">{title}</h1> : <h1 className="truncate text-base font-semibold">{title}</h1>}
      <main
        className={embed ? 'flex min-h-0 flex-1 items-center justify-center p-2' : 'flex flex-col'}
        style={{ touchAction: 'pan-y' }}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (touch.current = null)}
      >
        <SlideStage deck={deck} slide={slide} revision={0} resolveSrc={resolveSrc} reservedRem={embed ? 4.5 : 10} total={total} />
      </main>
      <nav aria-label={t.published.controls} className={embed ? 'flex items-center justify-center gap-2 px-2 pb-2' : 'flex flex-wrap items-center justify-center gap-2'}>
        <Button type="button" variant="outline" size="icon" aria-label={t.published.previous} disabled={!options.loop && index === 0} onClick={() => setIndex((i) => stepIndex(i, total, -1, options.loop))}>
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span className="min-w-24 text-center text-sm tabular-nums text-muted-foreground" aria-hidden="true">
          {counter}
        </span>
        <Button type="button" variant="outline" size="icon" aria-label={t.published.next} disabled={!options.loop && index === total - 1} onClick={() => setIndex((i) => stepIndex(i, total, 1, options.loop))}>
          <ChevronRight aria-hidden="true" />
        </Button>
        {total > 1 ? (
          <Button type="button" variant="outline" size="icon" aria-label={playing ? t.published.pause : t.published.play} aria-pressed={playing} onClick={() => setPlaying((p) => !p)}>
            {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </Button>
        ) : null}
        {!embed && total > 1 ? (
          <select
            aria-label={t.published.slidePicker}
            value={index}
            className="h-9 max-w-56 rounded-md border bg-background px-2 text-sm"
            onChange={(e) => go(Number(e.target.value))}
          >
            {deck.slides.map((s, i) => (
              <option key={s.id} value={i}>
                {s.number}. {s.title || t.published.untitledSlide}
              </option>
            ))}
          </select>
        ) : null}
      </nav>
      {embed ? null : <p className="text-center text-xs text-muted-foreground">{t.published.keyboardHint}</p>}
    </div>
  )
}
