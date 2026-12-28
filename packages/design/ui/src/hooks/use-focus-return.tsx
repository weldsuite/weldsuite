"use client"

import * as React from "react"

/**
 * Where the keyboard was when a layer (dialog, sheet, popover) opened, nearest
 * first: the focused element, then the button behind each menu or popover it
 * was in. A menu item is gone by the time the dialog it opened closes, so the
 * menu's own button comes after it.
 */
function focusTrail(content: Element | null): HTMLElement[] {
  const trail: HTMLElement[] = []
  let current = document.activeElement
  while (current instanceof HTMLElement && current !== document.body && !trail.includes(current)) {
    if (content?.contains(current)) break
    trail.push(current)
    current = layerOpener(current)
  }
  return trail
}

/** The button that opened the menu or popover `element` is in. */
function layerOpener(element: HTMLElement): Element | null {
  const layer = element.closest<HTMLElement>("[role=menu], [role=dialog], [role=listbox]")
  if (!layer) return null
  if (layer.id) {
    const opener = document.querySelector(`[aria-controls=${JSON.stringify(layer.id)}]`)
    if (opener) return opener
  }
  const labelledBy = layer.getAttribute("aria-labelledby")
  // A menu is named after its button; a dialog after its title, which takes no focus.
  return layer.getAttribute("role") === "menu" && labelledBy ? document.getElementById(labelledBy) : null
}

/**
 * Puts the keyboard back where it was when a layer closes. Radix only does this
 * for a layer with a trigger; one opened from code (a button elsewhere, a menu
 * item, a shortcut) left the focus at the top of the page.
 *
 * Render `<FocusReturnMark onMark={markFocus} />` as the content's first child: it
 * notes the focus as the layer opens, before anything in it takes the focus.
 * Call `returnFocus` from `onCloseAutoFocus`; it does nothing when the focus
 * has already moved on, or when there is nowhere to go back to.
 */
export function useFocusReturn() {
  const trail = React.useRef<HTMLElement[]>([])

  const markFocus = React.useCallback((marker: HTMLElement | null) => {
    if (!marker) return
    const found = focusTrail(marker.parentElement)
    // Empty when the layer already holds the focus: keep what was noted first.
    if (found.length > 0 || !marker.parentElement?.contains(document.activeElement)) trail.current = found
  }, [])

  const returnFocus = React.useCallback((event: Event) => {
    if (event.defaultPrevented) return
    const active = document.activeElement
    if (active && active !== document.body) return
    const target = trail.current.find((element) => element.isConnected && !element.matches(":disabled"))
    if (!target) return
    event.preventDefault()
    target.focus({ preventScroll: true })
  }, [])

  return { markFocus, returnFocus }
}

/**
 * Notes the focus as the layer around it opens; see `useFocusReturn`. `onOpen`
 * gets the layer's content while it is open, and may return what to do when it
 * is gone.
 */
export function FocusReturnMark({
  onMark,
  onOpen,
}: Readonly<{
  onMark: (marker: HTMLElement | null) => void
  onOpen?: (content: HTMLElement) => () => void
}>) {
  const marker = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    onMark(marker.current)
  }, [onMark])
  React.useEffect(() => {
    const content = marker.current?.parentElement
    return content ? onOpen?.(content) : undefined
  }, [onOpen])
  return <span ref={marker} hidden data-slot="focus-return-mark" />
}
