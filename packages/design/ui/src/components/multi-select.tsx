"use client"

import * as React from "react"
import { ChevronDown, Loader2, X } from "lucide-react"

import { cn } from "@weldsuite/ui/lib/utils"
import { fillTemplate } from "@weldsuite/ui/lib/ui-text"
import { useUiLabels } from "@weldsuite/ui/providers/ui-labels-provider"
import { Badge } from "@weldsuite/ui/components/badge"
import { Button, buttonVariants } from "@weldsuite/ui/components/button"
import { Checkbox } from "@weldsuite/ui/components/checkbox"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@weldsuite/ui/components/command"
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@weldsuite/ui/components/popover"

export interface MultiSelectOption {
  /** Stable value stored in the selection array. */
  value: string
  /** Human-readable label shown in the list and chips; also what search matches on. */
  label: string
  /**
   * Optional second line under the label in the list (an email, say), also
   * matched by the search and shown as the chip's tooltip. Tells apart
   * options that share a label.
   */
  description?: string
  /** Optional leading icon rendered in the list and chip. */
  icon?: React.ReactNode
  /** Disable selecting/deselecting this option. */
  disabled?: boolean
}

export interface MultiSelectProps {
  options: MultiSelectOption[]
  /** Currently selected option values (controlled). */
  value: string[]
  onChange: (value: string[]) => void
  /** Shown in the trigger when nothing is selected. */
  placeholder?: string
  /** Placeholder for the search box. */
  searchPlaceholder?: string
  /** Shown when the search yields no options. */
  emptyText?: string
  /** Whether the search box is shown. Defaults to true. */
  searchable?: boolean
  disabled?: boolean
  /** Max chips to render before collapsing the rest into a "+N" badge. */
  maxDisplay?: number
  /** Class for the trigger button. */
  className?: string
  /** Class for the popover content. */
  contentClassName?: string
  /** Class for each selected-option chip in the trigger. */
  chipClassName?: string
  id?: string
  "aria-label"?: string
  /** Id of help or error text for the field, read out with it. */
  "aria-describedby"?: string
  /** Marks the field as failing validation (red border, announced as invalid). */
  "aria-invalid"?: boolean
  /**
   * Pass through to Radix Popover. Use `true` when nested inside a Dialog so
   * the portaled list remains clickable (Dialog otherwise sets pointer-events
   * none on the body outside its content).
   */
  modal?: boolean
  /**
   * For a caller that searches itself (a query hook, say): called with the
   * typed text, and with `""` when the list closes. `options` are then shown
   * as given, never filtered here; `searching` says the next ones are on
   * their way.
   */
  onSearchChange?: (query: string) => void
  searching?: boolean
  /**
   * The options `value` stands for when they are not among the listed ones (a
   * server-searched list only holds a page of them), so every chip has its label.
   */
  selectedOptions?: MultiSelectOption[]
}

/**
 * MultiSelect — a general-purpose multi-select combobox.
 *
 * A trigger button shows the selected options as removable chips; a popover
 * exposes a searchable, checkbox-driven list. Controlled via `value`/`onChange`.
 * Built on the shared Popover + Command + Checkbox primitives.
 */
export function MultiSelect({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  emptyText,
  searchable = true,
  disabled = false,
  maxDisplay,
  className,
  contentClassName,
  chipClassName,
  id,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  modal = false,
  onSearchChange,
  searching = false,
  selectedOptions,
}: Readonly<MultiSelectProps>) {
  const uiLabels = useUiLabels()
  const labels = uiLabels.multiSelect
  const [open, setOpen] = React.useState(false)
  const [search, setSearch] = React.useState("")
  const valueId = React.useId()
  const selected = value ?? []

  const optionByValue = React.useMemo(() => {
    const map = new Map<string, MultiSelectOption>()
    for (const option of selectedOptions ?? []) map.set(option.value, option)
    for (const option of options) map.set(option.value, option)
    return map
  }, [options, selectedOptions])

  const handleSearchChange = (query: string) => {
    setSearch(query)
    onSearchChange?.(query)
  }

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    // The next opening starts from the full list.
    if (!next && search) handleSearchChange("")
  }

  const toggle = (optionValue: string) => {
    onChange(
      selected.includes(optionValue)
        ? selected.filter((v) => v !== optionValue)
        : [...selected, optionValue]
    )
  }

  const remove = (optionValue: string) => {
    onChange(selected.filter((v) => v !== optionValue))
  }

  const visibleChips =
    typeof maxDisplay === "number" ? selected.slice(0, maxDisplay) : selected
  const overflowCount = selected.length - visibleChips.length

  return (
    <Popover open={open} onOpenChange={handleOpenChange} modal={modal}>
      {/*
        The trigger is a stretched, empty button laid over the visible box so the
        chip "remove" controls can be real buttons beside it instead of being
        nested inside it (a button cannot contain another interactive element).
        The list lines up with the box, border included, not with the button.
      */}
      <PopoverAnchor asChild>
        <div
          className={cn(
            buttonVariants({ variant: "outline" }),
            "relative h-auto min-h-9 w-full justify-between gap-2 px-3 py-2",
            disabled && "pointer-events-none opacity-50",
            ariaInvalid && "border-destructive",
            className
          )}
        >
          <PopoverTrigger asChild>
            <Button
              id={id}
              type="button"
              variant="ghost"
              role="combobox"
              aria-expanded={open}
              aria-label={ariaLabel}
              aria-labelledby={ariaLabel ? undefined : valueId}
              aria-describedby={ariaDescribedBy}
              aria-invalid={ariaInvalid || undefined}
              disabled={disabled}
              className="absolute inset-0 h-auto w-full rounded-md hover:bg-transparent dark:hover:bg-transparent"
            />
          </PopoverTrigger>
          <span
            id={valueId}
            className="pointer-events-none relative z-[1] flex flex-1 flex-wrap items-center gap-1 overflow-hidden"
          >
            {selected.length === 0 ? (
              <span className="text-muted-foreground font-normal">
                {placeholder ?? labels.placeholder}
              </span>
            ) : (
              <>
                {visibleChips.map((v) => {
                  const option = optionByValue.get(v)
                  return (
                    <Badge
                      key={v}
                      variant="secondary"
                      title={option?.description}
                      className={cn("gap-1 pr-1 font-normal", chipClassName)}
                    >
                      {option?.icon}
                      {option?.label ?? v}
                      <button
                        type="button"
                        tabIndex={-1}
                        disabled={disabled}
                        aria-label={fillTemplate(labels.remove, { label: option?.label ?? v })}
                        className="hover:bg-muted-foreground/20 pointer-events-auto ml-0.5 inline-flex size-3.5 items-center justify-center rounded-sm disabled:pointer-events-none"
                        onClick={() => remove(v)}
                      >
                        <X className="size-3" />
                      </button>
                    </Badge>
                  )
                })}
                {overflowCount > 0 && (
                  <Badge variant="secondary" className={cn("font-normal", chipClassName)}>
                    +{overflowCount}
                  </Badge>
                )}
              </>
            )}
          </span>
          {open && searching ? (
            <Loader2 className="text-muted-foreground pointer-events-none size-4 shrink-0 animate-spin opacity-50" />
          ) : (
            <ChevronDown className="text-muted-foreground pointer-events-none size-4 shrink-0 opacity-50" />
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        className={cn("w-(--radix-popover-trigger-width) p-0", contentClassName)}
        align="start"
      >
        {/*
          Each item's cmdk value is the option's value, which is unique: with
          the label as the value, two options with the same label were one item
          to cmdk (both highlighted at once). Search matches the keywords, the
          label and description, never the value.
        */}
        <Command
          shouldFilter={!onSearchChange}
          filter={(_itemValue, search, keywords) =>
            (keywords ?? []).join(" ").toLowerCase().includes(search.toLowerCase()) ? 1 : 0
          }
        >
          {searchable && (
            <CommandInput
              placeholder={searchPlaceholder ?? labels.searchPlaceholder}
              value={search}
              onValueChange={handleSearchChange}
            />
          )}
          <CommandList>
            <CommandEmpty>{searching ? uiLabels.autocomplete.searching : (emptyText ?? labels.noResults)}</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const isSelected = selected.includes(option.value)
                return (
                  <CommandItem
                    key={option.value}
                    value={option.value}
                    keywords={option.description ? [option.label, option.description] : [option.label]}
                    disabled={option.disabled}
                    onSelect={() => toggle(option.value)}
                    className="gap-2"
                  >
                    <Checkbox checked={isSelected} className="pointer-events-none" />
                    {option.icon}
                    {option.description ? (
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{option.label}</span>
                        <span className="text-muted-foreground truncate text-xs">
                          {option.description}
                        </span>
                      </span>
                    ) : (
                      <span className="flex-1 truncate">{option.label}</span>
                    )}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
