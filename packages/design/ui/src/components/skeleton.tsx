import * as React from "react"
import { cn } from "../lib/utils"

/**
 * A placeholder block for content that is still loading. It pulses only when
 * the person allows motion, and keeps a visible system-gray fill in forced
 * colors (where the theme's background colors are dropped).
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        "bg-accent motion-safe:animate-pulse rounded-md forced-colors:bg-[GrayText] forced-colors:forced-color-adjust-none",
        className
      )}
      {...props}
    />
  )
}

export { Skeleton }
