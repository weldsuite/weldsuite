"use client"

import * as React from "react"
import * as PopoverPrimitive from "@radix-ui/react-popover"

import { cn } from "../lib/utils"
import { FocusReturnMark, useFocusReturn } from "../hooks/use-focus-return"

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  container,
  children,
  onInteractOutside,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  /**
   * Where the popover is rendered (the end of the page when not set). An
   * element right after what it points at keeps it next in the tab order.
   */
  container?: HTMLElement | null
}) {
  const { markFocus, returnFocus } = useFocusReturn()
  // A click elsewhere already says where the person wants to be.
  const leftByClick = React.useRef(false)
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-72 origin-(--radix-popover-content-transform-origin) rounded-md border p-4 shadow-md outline-hidden",
          className
        )}
        {...props}
        onInteractOutside={(event) => {
          onInteractOutside?.(event)
          if (!event.defaultPrevented) leftByClick.current = true
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (!leftByClick.current) returnFocus(event)
          leftByClick.current = false
        }}
      >
        <FocusReturnMark onMark={markFocus} />
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

/**
 * The arrow from the popover to what it points at, in the popover's fill and
 * border. It overlaps the border by a pixel, so the two read as one shape.
 */
function PopoverArrow({
  className,
  width = 14,
  height = 7,
  ...props
}: Readonly<Omit<React.ComponentProps<typeof PopoverPrimitive.Arrow>, "asChild" | "children">>) {
  return (
    <PopoverPrimitive.Arrow data-slot="popover-arrow" width={width} height={height} asChild {...props}>
      <svg
        viewBox="0 0 14 7"
        preserveAspectRatio="none"
        aria-hidden="true"
        className={cn("-translate-y-px overflow-visible", className)}
      >
        <path d="M0 0L7 7L14 0Z" className="fill-popover" />
        <path d="M0 0L7 7L14 0" className="fill-none stroke-border" vectorEffect="non-scaling-stroke" />
      </svg>
    </PopoverPrimitive.Arrow>
  )
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor, PopoverArrow }
