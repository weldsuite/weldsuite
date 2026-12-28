"use client"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"

import { cn } from "../lib/utils"
import { FocusReturnMark, useFocusReturn } from "../hooks/use-focus-return"
import { useTypedInput } from "../hooks/use-typed-input"
import { useUiLabels } from "../providers/ui-labels-provider"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./alert-dialog"
import { buttonVariants } from "./button"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  )
}

/** A window someone fills in and submits, as opposed to one that saves as you type or only searches. */
const FILLED_IN_WINDOW = "form, [data-slot=dialog-footer]"

type DialogContentProps = React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /**
   * Whether a click beside the window, or Escape, asks before it throws away
   * what was typed. When not set, a window with a form or a `DialogFooter`
   * asks. Set it for a window that saves by itself (`false`), or one that has
   * its own buttons at the bottom (`true`). Its own Cancel and close buttons
   * never ask.
   */
  confirmDiscard?: boolean
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  confirmDiscard,
  onInteractOutside,
  onEscapeKeyDown,
  onCloseAutoFocus,
  ...props
}: DialogContentProps) {
  const labels = useUiLabels()
  const { markFocus, returnFocus } = useFocusReturn()
  const { watch, hasTypedInput } = useTypedInput()
  const contentRef = React.useRef<HTMLElement | null>(null)
  const closeRef = React.useRef<HTMLButtonElement>(null)
  const [asking, setAsking] = React.useState(false)

  const watchContent = React.useCallback(
    (content: HTMLElement) => {
      contentRef.current = content
      const stopWatching = watch(content)
      return () => {
        contentRef.current = null
        stopWatching()
        setAsking(false)
      }
    },
    [watch]
  )

  const askFirst = (event: Event) => {
    if (event.defaultPrevented) return
    const asks = confirmDiscard ?? contentRef.current?.querySelector(FILLED_IN_WINDOW) != null
    if (!asks || !hasTypedInput()) return
    event.preventDefault()
    setAsking(true)
  }

  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid w-full grid-cols-[minmax(0,1fr)] max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg duration-200 sm:max-w-lg",
          className
        )}
        {...props}
        onInteractOutside={(event) => {
          onInteractOutside?.(event)
          askFirst(event)
        }}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event)
          askFirst(event)
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          returnFocus(event)
        }}
      >
        <FocusReturnMark onMark={markFocus} onOpen={watchContent} />
        {/* Closes the window the way its own close button does, whether or not it shows one. */}
        <DialogPrimitive.Close ref={closeRef} hidden tabIndex={-1} />
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="data-[state=open]:bg-accent data-[state=open]:text-muted-foreground absolute top-3 right-3 rounded-md p-2 text-gray-500 transition-colors hover:text-gray-900 hover:bg-gray-100 dark:hover:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={2} />
            <span className="sr-only">{labels.close}</span>
          </DialogPrimitive.Close>
        )}
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{labels.dialog.discardTitle}</AlertDialogTitle>
              <AlertDialogDescription>{labels.dialog.discardDescription}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{labels.dialog.keepEditing}</AlertDialogCancel>
              <AlertDialogAction
                className={buttonVariants({ variant: "destructive" })}
                onClick={() => closeRef.current?.click()}
              >
                {labels.dialog.discard}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-none font-semibold", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
