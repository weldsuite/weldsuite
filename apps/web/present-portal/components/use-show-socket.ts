import { useEffect, useRef, useState } from 'react'
import type { ShowEvent } from '@weldsuite/app-api-client/schemas/presentations'
import { showSocketUrl } from '@/lib/client/api'
import { parseShowEvent, reconnectDelay } from '@/lib/show-state'

export type SocketStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

interface Options {
  showId: string
  token: string
  onEvent: (event: ShowEvent) => void
  /** The socket opened again after a gap: events may have been missed, so refetch what they carry. */
  onResync: () => void
}

/**
 * The show socket: opens it, hands over each ShowEvent, and reconnects with a
 * growing delay when it drops. After `ended` it stays closed.
 */
export function useShowSocket({ showId, token, onEvent, onResync }: Options): SocketStatus {
  const [status, setStatus] = useState<SocketStatus>('connecting')
  const handlers = useRef({ onEvent, onResync })

  useEffect(() => {
    handlers.current = { onEvent, onResync }
  })

  useEffect(() => {
    let socket: WebSocket | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    let everOpened = false
    let finished = false

    const open = () => {
      socket = new WebSocket(showSocketUrl(showId, token, window.location))
      socket.onopen = () => {
        attempt = 0
        setStatus('open')
        if (everOpened) handlers.current.onResync()
        everOpened = true
      }
      socket.onmessage = (message: MessageEvent) => {
        const event = parseShowEvent(message.data)
        if (!event) return
        if (event.type === 'ended') {
          finished = true
          setStatus('closed')
        }
        handlers.current.onEvent(event)
      }
      socket.onclose = () => {
        if (finished) return
        setStatus('reconnecting')
        timer = setTimeout(open, reconnectDelay(attempt++))
      }
    }
    open()

    return () => {
      finished = true
      clearTimeout(timer)
      if (socket) {
        socket.onclose = null
        socket.close()
      }
    }
  }, [showId, token])

  return status
}
