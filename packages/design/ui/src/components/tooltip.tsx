"use client"

import * as React from "react"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"

import { cn } from "../lib/utils"

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

/** Set inside a `TooltipGroup`: its tooltips use the group's provider instead of one each. */
const TooltipGroupContext = React.createContext(false)

/**
 * Tooltips that behave as one, as in a toolbar: each waits `delayDuration`
 * before it shows, and once one has shown, the next one hovered within
 * `skipDelayDuration` shows at once. Opt-in: a `Tooltip` outside a group
 * keeps its own provider and shows straight away.
 */
function TooltipGroup({
  delayDuration = 500,
  skipDelayDuration = 300,
  children,
}: Readonly<{ delayDuration?: number; skipDelayDuration?: number; children: React.ReactNode }>) {
  return (
    <TooltipPrimitive.Provider data-slot="tooltip-group" delayDuration={delayDuration} skipDelayDuration={skipDelayDuration}>
      <TooltipGroupContext.Provider value={true}>{children}</TooltipGroupContext.Provider>
    </TooltipPrimitive.Provider>
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const inGroup = React.useContext(TooltipGroupContext)
  const root = <TooltipPrimitive.Root data-slot="tooltip" {...props} />
  return inGroup ? root : <TooltipProvider>{root}</TooltipProvider>
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "bg-primary text-primary-foreground animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-fit origin-(--radix-tooltip-content-transform-origin) rounded-md px-3 py-1.5 text-xs text-balance",
          className
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow className="bg-primary fill-primary z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px]" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, TooltipGroup }
