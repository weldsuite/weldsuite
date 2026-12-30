"use client"

import * as React from "react"
import { Loader2 } from "lucide-react"

import type { AutocompleteOption } from "@weldsuite/ui/components/autocomplete"
import { commandItemClassName } from "@weldsuite/ui/components/command"
import { Input } from "@weldsuite/ui/components/input"
import { Popover, PopoverAnchor, PopoverContent } from "@weldsuite/ui/components/popover"
import { cn } from "@weldsuite/ui/lib/utils"

export interface SuggestInputProps extends React.ComponentProps<"input"> {
  /** Finds suggestions for the typed text. When it fails, the field is a plain text field. */
  onSearch: (query: string) => Promise<AutocompleteOption[]>
  /** A suggestion was picked. The caller decides what goes into the field. */
  onPick: (option: AutocompleteOption) => void
  /** Names the list of suggestions for screen readers. */
  suggestionsLabel: string
  debounceMs?: number
  /** Characters needed before `onSearch` is called. */
  minSearchLength?: number
  /** Shows the spinner for work of the caller's own (fetching what was picked, say). */
  loading?: boolean
}

/**
 * A text field that suggests while you type. Unlike `Autocomplete` the text
 * itself is the value: any text is fine, and a suggestion is only an offer. So
 * no row is highlighted until an arrow key or the pointer goes there, and Enter
 * still submits the form. The list stays away when there is nothing to suggest.
 *
 * It takes every prop of `Input`, controlled or not (React Hook Form's
 * `register` works), and searches on typing only, never on a value set by code.
 */
export function SuggestInput({
  onSearch,
  onPick,
  suggestionsLabel,
  debounceMs = 300,
  minSearchLength = 2,
  loading = false,
  className,
  onChange,
  onKeyDown,
  onBlur,
  ...props
}: Readonly<SuggestInputProps>) {
  const listId = React.useId()
  const [open, setOpen] = React.useState(false)
  const [suggestions, setSuggestions] = React.useState<AutocompleteOption[]>([])
  const [searching, setSearching] = React.useState(false)
  const [active, setActive] = React.useState(-1)
  const anchor = React.useRef<HTMLDivElement>(null)
  const list = React.useRef<HTMLDivElement>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  // Counts the searches, so an answer to an earlier one is dropped.
  const latest = React.useRef(0)

  React.useEffect(
    () => () => {
      latest.current += 1
      clearTimeout(timer.current)
    },
    []
  )

  React.useEffect(() => {
    if (active >= 0) list.current?.querySelector("[data-selected=true]")?.scrollIntoView({ block: "nearest" })
  }, [active])

  const stopSearch = () => {
    latest.current += 1
    clearTimeout(timer.current)
    setSearching(false)
  }

  const close = () => {
    setOpen(false)
    setActive(-1)
  }

  const search = (text: string, delay: number) => {
    stopSearch()
    const query = text.trim()
    if (query.length < minSearchLength) {
      setSuggestions([])
      close()
      return
    }
    const current = latest.current
    setSearching(true)
    timer.current = setTimeout(async () => {
      let found: AutocompleteOption[] = []
      try {
        found = await onSearch(query)
      } catch {
        // Nothing to suggest; the typed text stands.
      }
      if (latest.current !== current) return
      setSearching(false)
      setSuggestions(found)
      setActive(-1)
      setOpen(found.length > 0)
    }, delay)
  }

  const pick = (option: AutocompleteOption) => {
    stopSearch()
    setSuggestions([])
    close()
    onPick(option)
  }

  /** The next row that can be picked, round the ends of the list. */
  const step = (from: number, by: 1 | -1) => {
    const count = suggestions.length
    let next = from < 0 && by < 0 ? count : from
    for (let tries = 0; tries < count; tries += 1) {
      next = (next + by + count) % count
      if (!suggestions[next]?.disabled) return next
    }
    return -1
  }

  /** The arrows walk the list. The down arrow also opens it, after a search when there is nothing yet. */
  const handleArrow = (event: React.KeyboardEvent<HTMLInputElement>, by: 1 | -1) => {
    if (!open && by < 0) return
    event.preventDefault()
    if (open) {
      setActive(step(active, by))
    } else if (suggestions.length > 0) {
      setOpen(true)
      setActive(step(-1, 1))
    } else {
      search(event.currentTarget.value, 0)
    }
  }

  const handleEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const option = open ? suggestions[active] : undefined
    if (option) {
      event.preventDefault()
      pick(option)
    } else {
      // The form is being submitted with the typed text.
      stopSearch()
      close()
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event)
    // Keys that belong to an input method's own list are not for this one.
    if (event.defaultPrevented || event.nativeEvent.isComposing) return
    if (event.key === "ArrowDown") handleArrow(event, 1)
    else if (event.key === "ArrowUp") handleArrow(event, -1)
    else if (event.key === "Enter") handleEnter(event)
  }

  return (
    <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <PopoverAnchor asChild>
        <div ref={anchor} className="relative">
          <Input
            autoComplete="off"
            {...props}
            className={cn("pr-9", className)}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
            onChange={(event) => {
              onChange?.(event)
              search(event.target.value, debounceMs)
            }}
            onKeyDown={handleKeyDown}
            onBlur={(event) => {
              onBlur?.(event)
              stopSearch()
              close()
            }}
          />
          {(searching || loading) && (
            <Loader2
              aria-hidden
              className="text-muted-foreground pointer-events-none absolute inset-y-0 right-3 my-auto size-4 animate-spin opacity-50"
            />
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        ref={list}
        id={listId}
        role="listbox"
        aria-label={suggestionsLabel}
        align="start"
        // As tall as five rows with a description, so no row is cut in half.
        className="max-h-[min(16.25rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) scroll-py-1 overflow-x-hidden overflow-y-auto p-1"
        // The keyboard stays in the field the whole time.
        onOpenAutoFocus={(event) => event.preventDefault()}
        onMouseDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (event.target instanceof Node && anchor.current?.contains(event.target)) event.preventDefault()
        }}
        // A dialog blocks scrolling outside itself, and this list is drawn outside it.
        onWheel={(event) => event.stopPropagation()}
        onTouchMove={(event) => event.stopPropagation()}
        onMouseLeave={() => setActive(-1)}
      >
        {suggestions.map((option, index) => (
          // The field handles the keys (`aria-activedescendant`); a row is never focused.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <div
            key={option.value}
            id={`${listId}-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={index === active}
            aria-disabled={option.disabled || undefined}
            data-selected={index === active}
            data-disabled={option.disabled || undefined}
            className={cn(commandItemClassName, "cursor-pointer")}
            onMouseMove={() => {
              if (index !== active) setActive(index)
            }}
            onClick={() => pick(option)}
          >
            {option.icon}
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate">{option.label}</span>
              {option.description && (
                <span className="text-muted-foreground truncate text-xs">{option.description}</span>
              )}
            </div>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  )
}
