"use client"

import * as React from "react"

import { cn } from "../lib/utils"
import { Avatar, AvatarFallback } from "./avatar"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "./dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/** Someone else who has the same thing open right now. */
export interface PresencePerson {
  /** The person. Entries with the same id (their other tabs) show once. */
  id: string
  /** Their name, or "Ada (viewing)": the avatar's accessible name and tooltip. */
  label: string
  /** Their avatar at `size-7`, e.g. the platform's `CollabPeerAvatar`. */
  avatar: React.ReactNode
  /** Clicking the avatar, e.g. to go to where they are in the document. */
  onSelect?: () => void
  /**
   * The items of a menu the avatar opens instead (`DropdownMenuLabel`,
   * `DropdownMenuItem`, ...). Replaces `onSelect` and the tooltip.
   */
  menu?: React.ReactNode
}

export interface PresenceAvatarsProps {
  /** Everyone else here, in the order to show them. */
  people: readonly PresencePerson[]
  /** Names the row for screen readers, e.g. "People on this page". */
  label?: string
  /** Avatars shown before the rest fold into a count. */
  max?: number
  /** The count of the people not shown. Defaults to "+3". */
  formatMore?: (count: number) => string
  className?: string
}

const AVATAR_BUTTON =
  "rounded-[32%] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

/**
 * Who else is here, live: an overlapping row of avatars, one per person, the
 * rest folded into "+N". Each avatar shows the person's name on hover and
 * focus, and goes to them or opens a menu about them when clicked. Renders
 * nothing when nobody else is here.
 */
function PresenceAvatars({
  people,
  label,
  max = 5,
  formatMore = (count) => `+${count}`,
  className,
}: Readonly<PresenceAvatarsProps>) {
  const unique = [...new Map(people.map((person) => [person.id, person])).values()]
  if (unique.length === 0) return null
  const shown = unique.slice(0, Math.max(1, max))
  const rest = unique.slice(shown.length)

  return (
    <div
      data-slot="presence-avatars"
      role="group"
      aria-label={label}
      className={cn("flex items-center -space-x-1.5", className)}
    >
      {shown.map((person) => (
        <PresenceAvatar key={person.id} person={person} />
      ))}
      {rest.length > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span role="img" aria-label={rest.map((person) => person.label).join(", ")}>
              <Avatar className="size-7 ring-2 ring-background">
                <AvatarFallback className="text-[10px] font-medium">{formatMore(rest.length)}</AvatarFallback>
              </Avatar>
            </span>
          </TooltipTrigger>
          <TooltipContent>{rest.map((person) => person.label).join(", ")}</TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}

function PresenceAvatar({ person }: Readonly<{ person: PresencePerson }>) {
  if (person.menu) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={person.label} className={AVATAR_BUTTON}>
            {person.avatar}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">{person.menu}</DropdownMenuContent>
      </DropdownMenu>
    )
  }
  const trigger = person.onSelect ? (
    <button type="button" aria-label={person.label} onClick={person.onSelect} className={AVATAR_BUTTON}>
      {person.avatar}
    </button>
  ) : (
    <span role="img" aria-label={person.label} className="rounded-[32%]">
      {person.avatar}
    </span>
  )
  return (
    <Tooltip>
      {/* The tooltip repeats the accessible name, so it is not also wired
          as the description: a screen reader would read the name twice. */}
      <TooltipTrigger asChild aria-describedby={undefined}>
        {trigger}
      </TooltipTrigger>
      <TooltipContent>{person.label}</TooltipContent>
    </Tooltip>
  )
}

export { PresenceAvatars }
