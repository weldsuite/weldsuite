import { useCallback, useState } from 'react'

/**
 * A polite live region and the function that speaks into it. The text sits in
 * an element keyed by a counter, so the same sentence twice in a row is read
 * twice.
 */
export function useAnnouncer(): { announce: (message: string) => void; region: React.ReactNode } {
  const [message, setMessage] = useState({ text: '', n: 0 })
  const announce = useCallback((text: string) => setMessage((m) => ({ text, n: m.n + 1 })), [])
  const region = (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      <span key={message.n}>{message.text}</span>
    </div>
  )
  return { announce, region }
}
