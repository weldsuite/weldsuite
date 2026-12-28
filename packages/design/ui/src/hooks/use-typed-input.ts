"use client"

import * as React from "react"

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

function isField(element: Element): element is Field {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  )
}

/** What a field holds, or null for an element that is no field or only searches a list. */
function contentOf(element: Element): string | null {
  if (element.closest("[role=combobox], [role=searchbox], [type=search], [cmdk-input]")) return null
  if (element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio")) {
    return String(element.checked)
  }
  if (isField(element)) return element.value
  if (element instanceof HTMLElement && element.isContentEditable) return element.textContent ?? ""
  return null
}

/**
 * Whether someone changed a field inside an element and it still holds the
 * change. Only input by a person counts: values that load or that code fills
 * in don't, and neither does a field put back to what it was, or a search box.
 */
export function useTypedInput() {
  const before = React.useRef(new WeakMap<Element, string>())
  const typed = React.useRef(new Set<Element>())

  const watch = React.useCallback((root: HTMLElement) => {
    const note = (event: Event) => {
      const field = event.target
      if (!(field instanceof Element) || typed.current.has(field)) return
      const content = contentOf(field)
      if (content !== null) before.current.set(field, content)
    }
    const onInput = (event: Event) => {
      const field = event.target
      if (field instanceof Element && contentOf(field) !== null) typed.current.add(field)
    }
    root.addEventListener("focusin", note)
    root.addEventListener("beforeinput", note)
    // Before the click on a checkbox changes it.
    root.addEventListener("pointerdown", note, true)
    root.addEventListener("input", onInput)
    return () => {
      root.removeEventListener("focusin", note)
      root.removeEventListener("beforeinput", note)
      root.removeEventListener("pointerdown", note, true)
      root.removeEventListener("input", onInput)
      typed.current.clear()
    }
  }, [])

  const hasTypedInput = React.useCallback(
    () =>
      [...typed.current].some(
        (field) => field.isConnected && contentOf(field) !== (before.current.get(field) ?? "")
      ),
    []
  )

  return { watch, hasTypedInput }
}
