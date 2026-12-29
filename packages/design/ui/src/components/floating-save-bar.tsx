"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { Loader2 } from "lucide-react"

import { cn } from "../lib/utils"
import { useUiLabels } from "../providers/ui-labels-provider"
import { Button } from "./button"

/** The bar's height (54px), the 32px under it and a gap. */
const TOAST_BOTTOM_ABOVE_BAR = "98px"

const DockContext = React.createContext<{
  dock: HTMLElement | null
  setDock: (element: HTMLElement | null) => void
} | null>(null)

/**
 * Lets a page's `FloatingSaveBar` show in the layout's `FloatingSaveBarDock`
 * rather than where the page renders it: wrap the page and the dock in it.
 */
export function FloatingSaveBarProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [dock, setDock] = React.useState<HTMLElement | null>(null)
  const value = React.useMemo(() => ({ dock, setDock }), [dock])
  return <DockContext.Provider value={value}>{children}</DockContext.Provider>
}

/**
 * Where the page's save bar goes: put it last in the layout's scroll area, a
 * flex column, with the page's column width. It sits at the bottom of the
 * screen, below a short page, and stays there while a long page scrolls under
 * it; at the end of the page it sits below the content, so nothing stays
 * hidden behind it. Without a bar it takes no room.
 */
export function FloatingSaveBarDock({ className }: Readonly<{ className?: string }>) {
  const context = React.useContext(DockContext)
  return (
    <div
      ref={context?.setDock}
      data-slot="floating-save-bar-dock"
      // The 32px under the bar is see-through and lets clicks through.
      className={cn("pointer-events-none sticky bottom-0 z-10 mt-auto pb-8 empty:hidden", className)}
    />
  )
}

export interface FloatingSaveBarProps {
  /** There are changes: the bar shows only then (and while a save runs). */
  dirty: boolean
  /** A save is running: the buttons wait and Save shows a spinner. */
  saving?: boolean
  /** Saves. Leave it out when Save submits a form (`formId`). */
  onSave?: () => void
  /**
   * The `id` of the form that Save submits. The bar can render outside the
   * form (in the dock), so it submits through the button's `form` attribute.
   */
  formId?: string
  /** Puts the changes back. There is no Cancel without it. */
  onCancel?: () => void
  /** Keeps Save off, for a validation error. */
  saveDisabled?: boolean
  /** Defaults to the `save` label of `UiLabelsProvider`. */
  saveLabel?: React.ReactNode
  /** Defaults to the `cancel` label of `UiLabelsProvider`. */
  cancelLabel?: React.ReactNode
  /** The text on the left; "You have unsaved changes." when left out. */
  message?: React.ReactNode
  /** More buttons, before Cancel (a test print, a reset). */
  children?: React.ReactNode
  className?: string
}

/**
 * A page's Save and Cancel, in a bar that floats at the bottom of the screen
 * while there are unsaved changes, with a line on the left that says so. Inside
 * a `FloatingSaveBarProvider` it shows in the layout's `FloatingSaveBarDock`;
 * without one it sticks to the bottom of its own scroll area.
 */
export function FloatingSaveBar({
  dirty,
  saving = false,
  onSave,
  formId,
  onCancel,
  saveDisabled = false,
  saveLabel,
  cancelLabel,
  message,
  children,
  className,
}: Readonly<FloatingSaveBarProps>) {
  const labels = useUiLabels()
  const dock = React.useContext(DockContext)?.dock
  const visible = dirty || saving

  // Toasts show in the same corner: lift them above the bar (`--toast-bottom`
  // in `Toaster`), so a failed save's message never covers Save.
  React.useLayoutEffect(() => {
    if (!visible) return
    const root = document.documentElement
    root.style.setProperty("--toast-bottom", TOAST_BOTTOM_ABOVE_BAR)
    return () => {
      root.style.removeProperty("--toast-bottom")
    }
  }, [visible])

  // Nothing to save: no bar. It stays up while a save runs, so the spinner shows.
  if (!visible) return null

  const bar = (
    <div
      data-slot="floating-save-bar"
      className={cn(
        "pointer-events-auto flex items-center justify-end gap-2 rounded-xl border bg-card p-2 pl-4 text-card-foreground shadow-lg",
        // Save and Cancel stay on one line beside the text, which wraps; more buttons may need a line of their own.
        children ? "flex-wrap" : null,
        className,
      )}
    >
      <p className="mr-auto min-w-0 text-sm text-muted-foreground" aria-live="polite">
        {message ?? labels.saveBar.unsaved}
      </p>
      {children}
      {onCancel ? (
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
          {cancelLabel ?? labels.cancel}
        </Button>
      ) : null}
      <Button
        type={formId ? "submit" : "button"}
        form={formId}
        disabled={saving || saveDisabled}
        onClick={onSave}
      >
        {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
        {saveLabel ?? labels.save}
      </Button>
    </div>
  )

  if (dock) return createPortal(bar, dock)
  return <div className="sticky bottom-8 z-10 mt-6">{bar}</div>
}
