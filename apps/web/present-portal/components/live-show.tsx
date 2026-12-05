import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import type { JoinShowResult, PollAnswer, ShowEvent } from '@weldsuite/app-api-client/schemas/presentations'
import { Button } from '@weldsuite/ui/components/button'
import { useAnnouncer } from '@/components/announcer'
import { JoinForm } from '@/components/join-form'
import { MessageScreen } from '@/components/message-screen'
import { PollPanel } from '@/components/poll-panel'
import { usePortal } from '@/components/portal-context'
import { SlideStage } from '@/components/slide-stage'
import { useMediaUrls } from '@/components/use-media-urls'
import { useShowSocket } from '@/components/use-show-socket'
import { ApiError, fetchShowDeck, fetchShowMedia, joinShow, sendVote } from '@/lib/client/api'
import { getRespondentId } from '@/lib/client/respondent'
import { loadDeck, type LoadedDeck } from '@/lib/deck'
import { INITIAL_SHOW_STATE, reduceShowEvent, visiblePoll } from '@/lib/show-state'

type JoinState = { status: 'loading' } | { status: 'error'; error: 'notFound' | 'rateLimited' | 'failed' } | { status: 'ready'; join: JoinShowResult }

/** `/<code>`: joins the show by its code and follows it. */
export function LiveShow({ code }: Readonly<{ code: string }>) {
  const { t } = usePortal()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<JoinState>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    joinShow(code).then(
      (join) => !cancelled && setState({ status: 'ready', join }),
      (error: unknown) => {
        if (cancelled) return
        const kind = error instanceof ApiError ? (error.status === 404 || error.status === 410 ? 'notFound' : error.status === 429 ? 'rateLimited' : 'failed') : 'failed'
        setState({ status: 'error', error: kind })
      },
    )
    return () => {
      cancelled = true
    }
  }, [code, attempt])

  if (state.status === 'loading') {
    return (
      <MessageScreen title={t.live.loading}>
        <p role="status" className="sr-only">
          {t.live.loading}
        </p>
      </MessageScreen>
    )
  }
  if (state.status === 'error') {
    const message = state.error === 'notFound' ? t.join.notFound : state.error === 'rateLimited' ? t.join.tooManyAttempts : t.join.failed
    return (
      <MessageScreen title={t.join.title} body={message}>
        <div className="mt-2 flex w-full flex-col gap-3">
          {state.error === 'notFound' ? null : (
            <Button type="button" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              {t.live.retry}
            </Button>
          )}
          <JoinForm initialCode={code} />
        </div>
      </MessageScreen>
    )
  }
  return <LiveView key={state.join.showId} join={state.join} />
}

type DeckState = { status: 'loading' } | { status: 'error'; ended: boolean } | { status: 'ready'; revision: number; loaded: LoadedDeck }

function LiveView({ join }: Readonly<{ join: JoinShowResult }>) {
  const { t, fill } = usePortal()
  const { announce, region } = useAnnouncer()
  const [deck, setDeck] = useState<DeckState>({ status: 'loading' })
  const [show, dispatch] = useReducer(reduceShowEvent, INITIAL_SHOW_STATE)
  const [submitted, setSubmitted] = useState<Record<string, PollAnswer>>({})

  const refetch = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetchShowDeck(join.showId, join.token, signal)
        if (signal?.aborted) return
        setDeck({ status: 'ready', revision: res.revision, loaded: loadDeck(res.presentation) })
      } catch (error) {
        if (signal?.aborted) return
        // Keep showing the deck we have when only a refresh failed.
        setDeck((current) => (current.status === 'ready' ? current : { status: 'error', ended: error instanceof ApiError && (error.status === 404 || error.status === 410) }))
      }
    },
    [join.showId, join.token],
  )

  useEffect(() => {
    const controller = new AbortController()
    void refetch(controller.signal)
    return () => controller.abort()
  }, [refetch])

  const onEvent = useCallback((event: ShowEvent) => dispatch(event), [])
  const onResync = useCallback(() => void refetch(), [refetch])
  const socket = useShowSocket({ showId: join.showId, token: join.token, onEvent, onResync })

  // The presenter changed the deck: fetch the new snapshot (only when the announced revision is newer than ours).
  const loadedRevision = deck.status === 'ready' ? deck.revision : null
  useEffect(() => {
    if (show.deckRevision !== null && loadedRevision !== null && show.deckRevision > loadedRevision) void refetch()
  }, [show.deckRevision, loadedRevision, refetch])

  const loadMedia = useCallback((fileId: string, signal: AbortSignal) => fetchShowMedia(join.showId, join.token, fileId, signal), [join.showId, join.token])
  const resolveSrc = useMediaUrls(deck.status === 'ready' ? deck.loaded.mediaIds : [], loadMedia)

  const loaded = deck.status === 'ready' ? deck.loaded : null
  const slides = loaded?.slides ?? []
  const current = slides.find((s) => s.id === show.position?.slideId) ?? slides[0]
  const visible = loaded ? visiblePoll(loaded.polls, show.pollStates, current?.id ?? null) : null

  // Say what changed: the slide, a poll opening or closing, results appearing.
  const slideKey = current?.id ?? null
  const slideNumber = current?.number ?? 0
  const slideTitle = current?.title ?? ''
  const announcedSlide = useRef<string | null>(null)
  useEffect(() => {
    if (slideKey === null) return
    if (announcedSlide.current !== null && announcedSlide.current !== slideKey) {
      announce(fill(t.live.slideChanged, { number: slideNumber, total: slides.length, title: slideTitle || t.live.untitledSlide }))
    }
    announcedSlide.current = slideKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slideKey])

  const pollId = visible?.poll.id ?? null
  const question = visible?.poll.question ?? ''
  const isOpen = visible?.state.open ?? false
  const resultsOn = visible?.state.showResults ?? false
  const was = useRef({ pollId: null as string | null, open: false, results: false })
  useEffect(() => {
    const prev = was.current
    was.current = { pollId, open: isOpen, results: resultsOn }
    const samePoll = prev.pollId === pollId
    if (isOpen && !(samePoll && prev.open)) announce(fill(t.poll.opened, { question }))
    else if (prev.open && !isOpen) announce(t.poll.closedAnnouncement)
    if (resultsOn && !(samePoll && prev.results)) announce(t.poll.resultsAnnouncement)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pollId, isOpen, resultsOn])

  const submit = async (answer: PollAnswer, displayName: string | undefined) => {
    if (!visible) return
    const pollKey = visible.poll.id
    await sendVote(join.showId, join.token, {
      pollId: pollKey,
      respondentId: getRespondentId(),
      ...(displayName ? { displayName } : {}),
      answer,
    })
    setSubmitted((s) => ({ ...s, [pollKey]: answer }))
  }

  if (show.ended || (deck.status === 'error' && deck.ended)) {
    return (
      <MessageScreen title={t.live.ended.title} body={t.live.ended.body}>
        <Button asChild variant="outline" className="mt-2">
          <Link to="/">{t.live.ended.joinAnother}</Link>
        </Button>
      </MessageScreen>
    )
  }
  if (deck.status === 'error') {
    return (
      <MessageScreen title={t.live.loadFailed}>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setDeck({ status: 'loading' })
            void refetch()
          }}
        >
          {t.live.retry}
        </Button>
      </MessageScreen>
    )
  }
  if (deck.status === 'loading' || !loaded) {
    return (
      <MessageScreen title={join.title}>
        <p role="status" className="text-sm text-muted-foreground">
          {t.live.loading}
        </p>
      </MessageScreen>
    )
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-4 p-3 sm:p-6">
      {region}
      <header className="flex items-baseline justify-between gap-3">
        <h1 className="min-w-0 truncate text-base font-semibold">{join.title}</h1>
        {socket === 'open' || socket === 'closed' ? null : (
          <p role="status" className="shrink-0 text-xs text-muted-foreground">
            {socket === 'connecting' ? t.live.connecting : t.live.reconnecting}
          </p>
        )}
      </header>
      <main className="flex flex-col gap-4">
        <SlideStage deck={loaded} slide={current} revision={deck.status === 'ready' ? deck.revision : 0} resolveSrc={resolveSrc} reservedRem={visible ? 22 : 8} total={slides.length} />
        <p className="text-center text-xs text-muted-foreground">
          {show.position === null ? t.live.waiting : current ? fill(t.live.slideLabel, { number: current.number, total: slides.length }) : t.live.followingHint}
        </p>
        {visible ? (
          <PollPanel visible={visible} result={show.results[visible.poll.id]} submitted={submitted[visible.poll.id] ?? null} onSubmit={submit} onAnnounce={announce} />
        ) : null}
      </main>
    </div>
  )
}
