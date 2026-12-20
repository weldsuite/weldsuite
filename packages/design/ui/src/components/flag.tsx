import * as React from "react"

import { cn } from "@weldsuite/ui/lib/utils"

/**
 * A flag drawing: any component that renders a 3:2 flag as an `<svg>`, such as
 * the ones `country-flag-icons/react/3x2` exports. The library ships no flags
 * itself, so an app bundles only the ones it shows.
 */
export type FlagIcon = React.ComponentType<{ className?: string; preserveAspectRatio?: string }>

export interface FlagProps {
  /** The flag to draw. */
  icon: FlagIcon
  /**
   * What the flag stands for, for a flag shown on its own. Leave it out when a
   * name sits next to the flag: the flag is then decorative and hidden from
   * screen readers.
   */
  label?: string
  className?: string
}

/**
 * A flag at the size of an inline icon (21×14), with slightly rounded corners
 * and a hairline edge so a flag with white in it keeps its shape on a light
 * page.
 */
function Flag({ icon: Icon, label, className }: Readonly<FlagProps>) {
  return (
    <span
      data-slot="flag"
      aria-hidden={label ? undefined : true}
      className={cn(
        "relative inline-flex h-3.5 w-[21px] shrink-0 overflow-hidden rounded-[3px]",
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-black/10 dark:after:ring-white/15",
        className
      )}
    >
      {/* The size- class also keeps menus and buttons, which size every icon
          without one to 16px, from shrinking the flag inside its frame. */}
      <Icon className="size-full" preserveAspectRatio="xMidYMid slice" />
      {/* The name, for screen readers, of a flag shown on its own. */}
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  )
}

export { Flag }
