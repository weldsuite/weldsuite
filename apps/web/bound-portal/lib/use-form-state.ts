import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'

/**
 * A form that posts once. The first submit goes through (the browser posts
 * the form, the page answers 303); a second one before the page changes is
 * dropped. The buttons are marked `aria-disabled` rather than `disabled`: a
 * disabled submitter would drop its own name and value from the post. A page
 * restored from the back/forward cache can post again.
 */
export function useSubmitOnce(): { pending: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void } {
  const sent = useRef(false)
  const [pending, setPending] = useState(false)
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      sent.current = false
      setPending(false)
    }
    window.addEventListener('pageshow', reset)
    return () => window.removeEventListener('pageshow', reset)
  }, [])
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (sent.current) {
      event.preventDefault()
      return
    }
    sent.current = true
    setPending(true)
  }
  return { pending, onSubmit }
}

/** Moves focus to the element once it is on the page (a result heading, an error), so it is read out first. */
export function useFocusOnMount<T extends HTMLElement>(when: boolean): RefObject<T | null> {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (when) ref.current?.focus()
  }, [when])
  return ref
}
