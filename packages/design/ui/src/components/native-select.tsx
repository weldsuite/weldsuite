import * as React from "react"

import { cn } from "@weldsuite/ui/lib/utils"

/**
 * The browser's own `<select>`, styled like `Input`. For a long list (time
 * zones, countries) or a public page on a phone, where the platform picker
 * beats a custom popover: it brings type-ahead, the touch wheel and screen
 * reader support for free. Use `Select` when options need rich content.
 */
function NativeSelect({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        "border-input text-foreground dark:bg-input/30 h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none md:text-sm",
        "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      {children}
    </select>
  )
}

export { NativeSelect }
