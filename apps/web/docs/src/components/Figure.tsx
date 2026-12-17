import { useCallback, useEffect, useState } from 'react'
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react'

const ZOOM_STEPS = [1, 1.25, 1.5, 2, 2.5, 3] as const

function ToolbarButton({
  children,
  onClick,
  disabled,
  label,
}: Readonly<{
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
  label: string
}>) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="relative inline-flex h-8 cursor-pointer items-center justify-center rounded-[10px] border px-2.5 text-sm transition-colors duration-300 button-outline hover:duration-50 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  )
}

export function Figure({
  src,
  alt,
  caption,
}: Readonly<{
  src: string
  alt: string
  caption?: string
}>) {
  const [open, setOpen] = useState(false)
  const [zoomIndex, setZoomIndex] = useState(0)

  const scale = ZOOM_STEPS[zoomIndex]
  const canZoomIn = zoomIndex < ZOOM_STEPS.length - 1
  const canZoomOut = zoomIndex > 0

  const zoomIn = useCallback(
    () => setZoomIndex((i) => Math.min(i + 1, ZOOM_STEPS.length - 1)),
    [],
  )
  const zoomOut = useCallback(
    () => setZoomIndex((i) => Math.max(i - 1, 0)),
    [],
  )
  const resetZoom = useCallback(() => setZoomIndex(0), [])

  useEffect(() => {
    if (!open) {
      setZoomIndex(0)
      return
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        zoomIn()
      } else if (event.key === '-') {
        event.preventDefault()
        zoomOut()
      } else if (event.key === '0') {
        event.preventDefault()
        resetZoom()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, zoomIn, zoomOut, resetZoom])

  return (
    <>
      <figure className="media">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="block w-full cursor-zoom-in rounded-xl text-left"
          aria-label={`View larger: ${alt}`}
        >
          <img
            src={src}
            alt={alt}
           
            decoding="async"
            className="block h-auto max-w-full rounded-xl border border-subtle-stroke"
          />
        </button>
        {caption ? (
          <figcaption className="mt-3 text-center text-sm text-accent-foreground">{caption}</figcaption>
        ) : null}
      </figure>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        className="fixed inset-0 z-100"
      >
        <div
          className="fixed inset-0 bg-primary-background/90 backdrop-blur-xs"
          aria-hidden="true"
        />

        <div className="fixed inset-0 flex flex-col">
          <DialogPanel className="flex min-h-0 flex-1 flex-col">
            <DialogTitle className="sr-only">{alt}</DialogTitle>

            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-subtle-stroke bg-primary-background px-4 py-3 sm:px-6">
              <p className="truncate text-sm text-accent-foreground">{alt}</p>
              <div className="flex shrink-0 items-center gap-1.5">
                <ToolbarButton
                  onClick={zoomOut}
                  disabled={!canZoomOut}
                  label="Zoom out"
                >
                  −
                </ToolbarButton>
                <span className="min-w-[3.5rem] text-center text-sm text-accent-foreground tabular-nums">
                  {Math.round(scale * 100)}%
                </span>
                <ToolbarButton
                  onClick={zoomIn}
                  disabled={!canZoomIn}
                  label="Zoom in"
                >
                  +
                </ToolbarButton>
                <ToolbarButton onClick={resetZoom} label="Reset zoom">
                  Reset
                </ToolbarButton>
                <ToolbarButton onClick={() => setOpen(false)} label="Close">
                  Close
                </ToolbarButton>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              <div
                className="relative min-h-full p-4 sm:p-8"
                style={{ width: `${scale * 100}%`, minWidth: '100%' }}
              >
                {/* Clicking the dark area around the image closes the viewer. */}
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label="Close"
                  className="absolute inset-0 h-full w-full cursor-default"
                  onClick={() => setOpen(false)}
                />
                <div
                  className="relative mx-auto"
                  style={{ maxWidth: scale === 1 ? 'min(96vw, 1200px)' : 'none' }}
                >
                  <img
                    src={src}
                    alt={alt}
                    className="block h-auto w-full rounded-xl border border-subtle-stroke shadow-floating"
                    draggable={false}
                  />
                </div>
              </div>
            </div>

            {caption ? (
              <p className="shrink-0 border-t border-subtle-stroke bg-primary-background px-4 py-3 text-center text-sm text-accent-foreground sm:px-6">
                {caption}
              </p>
            ) : null}
          </DialogPanel>
        </div>
      </Dialog>
    </>
  )
}
