import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import type { PublishedDeckInfo } from '@weldsuite/app-api-client/schemas/presentations'
import { Button } from '@weldsuite/ui/components/button'
import { Input } from '@weldsuite/ui/components/input'
import { Label } from '@weldsuite/ui/components/label'
import { DeckPlayer } from '@/components/deck-player'
import { MessageScreen } from '@/components/message-screen'
import { usePortal } from '@/components/portal-context'
import { useMediaUrls } from '@/components/use-media-urls'
import { ApiError, fetchPublication, fetchPublishedDeck, fetchPublishedMedia, unlockPublication } from '@/lib/client/api'
import { clearViewerToken, loadViewerToken, saveViewerToken } from '@/lib/client/viewer-token'
import { loadDeck, type LoadedDeck } from '@/lib/deck'
import type { PlayOptions } from '@/lib/embed-options'

type State =
  | { status: 'loading' }
  | { status: 'notFound' }
  | { status: 'error' }
  | { status: 'password'; info: PublishedDeckInfo; expired: boolean }
  | { status: 'ready'; info: PublishedDeckInfo; deck: LoadedDeck; viewerToken: string | null }

const isGone = (error: unknown) => error instanceof ApiError && (error.status === 404 || error.status === 410)

/**
 * `/p/<token>` and `/embed/<token>`: the published deck, behind its password
 * when it has one.
 */
export function PublishedDeck({ token, embed, options }: Readonly<{ token: string; embed: boolean; options: PlayOptions }>) {
  const { t } = usePortal()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  const open = useCallback(
    async (info: PublishedDeckInfo, viewerToken: string | null, signal?: AbortSignal) => {
      try {
        const res = await fetchPublishedDeck(token, viewerToken, signal)
        if (signal?.aborted) return
        setState({ status: 'ready', info, deck: loadDeck(res.presentation), viewerToken })
      } catch (error) {
        if (signal?.aborted) return
        if (isGone(error)) return setState({ status: 'notFound' })
        // A viewer token that no longer works: ask for the password again.
        if (error instanceof ApiError && (error.status === 401 || error.status === 403) && info.needsPassword) {
          clearViewerToken(token)
          return setState({ status: 'password', info, expired: viewerToken !== null })
        }
        setState({ status: 'error' })
      }
    },
    [token],
  )

  useEffect(() => {
    const controller = new AbortController()
    setState({ status: 'loading' })
    fetchPublication(token, controller.signal).then(
      (info) => {
        if (controller.signal.aborted) return
        if (!info.needsPassword) return void open(info, null, controller.signal)
        const stored = loadViewerToken(token)
        if (stored) return void open(info, stored, controller.signal)
        setState({ status: 'password', info, expired: false })
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        setState(isGone(error) ? { status: 'notFound' } : { status: 'error' })
      },
    )
    return () => controller.abort()
  }, [token, attempt, open])

  const title = (state.status === 'ready' || state.status === 'password' ? state.info.title : '') || t.meta.deckFallbackTitle
  useEffect(() => {
    document.title = title
  }, [title])

  switch (state.status) {
    case 'loading':
      return (
        <MessageScreen title={t.published.loading}>
          <p role="status" className="sr-only">
            {t.published.loading}
          </p>
        </MessageScreen>
      )
    case 'notFound':
      return <MessageScreen title={t.published.notFound.title} body={t.published.notFound.body} />
    case 'error':
      return (
        <MessageScreen title={t.published.loadFailed}>
          <Button type="button" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {t.published.retry}
          </Button>
        </MessageScreen>
      )
    case 'password':
      return (
        <PasswordPrompt
          title={state.info.title || t.meta.deckFallbackTitle}
          expired={state.expired}
          onUnlock={async (password) => {
            const { token: viewerToken } = await unlockPublication(token, password)
            saveViewerToken(token, viewerToken)
            await open(state.info, viewerToken)
          }}
        />
      )
    case 'ready':
      return <ReadyDeck token={token} viewerToken={state.viewerToken} deck={state.deck} title={title} embed={embed} options={options} />
  }
}

function ReadyDeck({ token, viewerToken, deck, title, embed, options }: Readonly<{ token: string; viewerToken: string | null; deck: LoadedDeck; title: string; embed: boolean; options: PlayOptions }>) {
  const loadMedia = useCallback((fileId: string, signal: AbortSignal) => fetchPublishedMedia(token, viewerToken, fileId, signal), [token, viewerToken])
  const resolveSrc = useMediaUrls(deck.mediaIds, loadMedia)
  return <DeckPlayer deck={deck} title={title} options={options} embed={embed} resolveSrc={resolveSrc} />
}

function PasswordPrompt({ title, expired, onUnlock }: Readonly<{ title: string; expired: boolean; onUnlock: (password: string) => Promise<void> }>) {
  const { t, fill } = usePortal()
  const id = useId()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(expired ? t.published.sessionExpired : null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!password || busy) return
    setBusy(true)
    setError(null)
    try {
      await onUnlock(password)
    } catch (e) {
      setError(e instanceof ApiError && (e.status === 401 || e.status === 403) ? t.published.wrongPassword : t.published.unlockFailed)
      setBusy(false)
    }
  }

  return (
    <MessageScreen title={t.published.passwordTitle} body={fill(t.published.passwordBody, { title })}>
      <form onSubmit={(e) => void submit(e)} className="mt-2 flex w-full flex-col gap-3 text-left">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-password`}>{t.published.passwordLabel}</Label>
          <Input
            id={`${id}-password`}
            type="password"
            autoComplete="off"
            value={password}
            maxLength={200}
            aria-invalid={error !== null}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error ? (
            <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <Button type="submit" disabled={busy || !password}>
          {busy ? t.published.unlocking : t.published.unlock}
        </Button>
      </form>
    </MessageScreen>
  )
}
