"use client"

import * as React from "react"
import { Check, ChevronsUpDown, X, Loader2 } from "lucide-react"

import { cn } from "../lib/utils"
import { fillTemplate, formatNumber } from "../lib/ui-text"
import { useUiLabels } from "../providers/ui-labels-provider"
import { Button } from "./button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./popover"

export interface AutocompleteOption {
  value: string
  label: string
  icon?: React.ReactNode
  description?: string
  disabled?: boolean
}

export interface AutocompleteProps {
  options?: AutocompleteOption[]
  value?: string
  onValueChange?: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  className?: string
  disabled?: boolean
  clearable?: boolean
  loading?: boolean
  renderOption?: (option: AutocompleteOption) => React.ReactNode
  filterOption?: (option: AutocompleteOption, search: string) => boolean
  onSearch?: (query: string) => Promise<AutocompleteOption[]>
  debounceMs?: number
  /**
   * For a caller that searches itself (a query hook, say): called with the
   * typed text, and with `""` when the list closes. `options` are then shown as given, never
   * filtered here; `searching` says the next ones are on their way.
   */
  onSearchChange?: (query: string) => void
  searching?: boolean
  /**
   * A first row for "nothing chosen" ("All suppliers", "No warehouse"). It
   * stands for an empty `value`: the trigger shows it, and picking it calls
   * `onValueChange("")`. It replaces the clear button.
   */
  emptyOption?: { label: string }
  /**
   * Characters needed before `onSearch` is called; `0` also runs it for an empty search, so the
   * list shows the first results as soon as it opens.
   */
  minSearchLength?: number
  /**
   * The option `value` stands for when it is not among the listed ones (a server-searched list
   * only holds a page of them), so the trigger can always show the chosen one.
   */
  selectedOption?: AutocompleteOption
  /** Empty-list text while `onSearch` is running. */
  searchingText?: string
  /** Shown in the trigger while `loading`. */
  loadingText?: string
  /** Id of the trigger, so a `<label htmlFor>` names it. */
  id?: string
  "aria-label"?: string
  "aria-labelledby"?: string
  "aria-describedby"?: string
  "aria-invalid"?: boolean | "true" | "false"
}

export function Autocomplete({
  options = [],
  value,
  onValueChange,
  placeholder: placeholderProp,
  searchPlaceholder: searchPlaceholderProp,
  emptyText: emptyTextProp,
  className,
  disabled = false,
  clearable = true,
  loading = false,
  renderOption,
  filterOption,
  onSearch,
  onSearchChange,
  searching = false,
  emptyOption,
  debounceMs = 300,
  minSearchLength = 2,
  selectedOption: selectedOptionProp,
  searchingText: searchingTextProp,
  loadingText: loadingTextProp,
  id,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: Readonly<AutocompleteProps>) {
  const uiLabels = useUiLabels()
  const labels = uiLabels.autocomplete
  const placeholder = placeholderProp ?? labels.placeholder
  const searchPlaceholder = searchPlaceholderProp ?? labels.searchPlaceholder
  const emptyText = emptyTextProp ?? labels.noResults
  const searchingText = searchingTextProp ?? labels.searching
  const loadingText = loadingTextProp ?? uiLabels.loading
  const [open, setOpen] = React.useState(false)
  const [search, setSearch] = React.useState("")
  const [fetchedOptions, setFetchedOptions] = React.useState<AutocompleteOption[]>([])
  const [isFetching, setIsFetching] = React.useState(false)
  // The option picked last: a searched list no longer holds it once the search is cleared.
  const [pickedOption, setPickedOption] = React.useState<AutocompleteOption>()
  const debounceTimerRef = React.useRef<NodeJS.Timeout | null>(null)

  // Determine which options to use
  // If using onSearch and search meets minSearchLength, use fetched options
  // Otherwise, use static options (initial data)
  const activeOptions = React.useMemo(() => {
    if (onSearch && search.length >= minSearchLength) {
      return fetchedOptions
    }
    return options
  }, [onSearch, search, minSearchLength, fetchedOptions, options])

  const selectedOption = React.useMemo(
    () => {
      // Check both activeOptions and static options for the selected value
      return activeOptions.find((option) => option.value === value) ||
             options.find((option) => option.value === value) ||
             [selectedOptionProp, pickedOption].find((option) => option?.value === value)
    },
    [activeOptions, options, value, selectedOptionProp, pickedOption]
  )

  // Fetch options when search changes (only if onSearch is provided)
  React.useEffect(() => {
    if (!onSearch || !open) return

    // Clear previous timer
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
    }

    // If search is below minimum length, clear fetched options
    if (search.length < minSearchLength) {
      setFetchedOptions([])
      setIsFetching(false)
      return
    }

    // Set loading state
    setIsFetching(true)

    // Debounce the search; an answer to an earlier search is dropped.
    let cancelled = false
    debounceTimerRef.current = setTimeout(async () => {
      try {
        const results = await onSearch(search)
        if (!cancelled) setFetchedOptions(results)
      } catch (error) {
        console.error("Error fetching autocomplete options:", error)
        if (!cancelled) setFetchedOptions([])
      } finally {
        if (!cancelled) setIsFetching(false)
      }
    }, debounceMs)

    return () => {
      cancelled = true
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
    }
  }, [search, onSearch, open, debounceMs, minSearchLength])

  // Filter options
  const filteredOptions = React.useMemo(() => {
    // If using onSearch and search meets minSearchLength, return fetched options as-is
    if (onSearch && search.length >= minSearchLength) {
      return fetchedOptions
    }

    // The caller searches: its options are the answer
    if (onSearchChange) return options

    // Otherwise, show static options (with optional local filtering)
    if (!search) return options

    // Apply custom filter if provided
    if (filterOption) {
      return options.filter((option) => filterOption(option, search))
    }

    // Default local filtering
    const searchLower = search.toLowerCase()
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(searchLower) ||
        option.value.toLowerCase().includes(searchLower) ||
        option.description?.toLowerCase().includes(searchLower)
    )
  }, [options, fetchedOptions, search, filterOption, onSearch, onSearchChange, minSearchLength])

  const handleSearchChange = (query: string) => {
    setSearch(query)
    onSearchChange?.(query)
  }

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    // The next opening starts from the full list.
    if (!next && search) handleSearchChange("")
  }

  const handleSelect = (selectedValue: string) => {
    const isSameValue = selectedValue === value
    // With a row for "nothing chosen", that row clears; the chosen one stays.
    setPickedOption(activeOptions.find((option) => option.value === selectedValue))
    if (!isSameValue || !emptyOption) onValueChange?.(isSameValue ? "" : selectedValue)
    handleOpenChange(false)
  }

  const handleClear = React.useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      onValueChange?.("")
    },
    [onValueChange]
  )

  const defaultRenderOption = React.useCallback(
    (option: AutocompleteOption) => (
      <>
        {option.icon && <span className="mr-2">{option.icon}</span>}
        <div className="flex flex-col gap-0.5">
          <span>{option.label}</span>
          {option.description && (
            <span className="text-xs text-muted-foreground">
              {option.description}
            </span>
          )}
        </div>
      </>
    ),
    []
  )

  // Determine the empty message based on state
  const getEmptyMessage = () => {
    if (isFetching || searching) {
      return searchingText
    }
    if (onSearch && search.length > 0 && search.length < minSearchLength) {
      return fillTemplate(labels.typeAtLeast, { count: formatNumber(uiLabels.locale, minSearchLength) })
    }
    return emptyText
  }

  let triggerLabel = placeholder
  if (loading) {
    triggerLabel = loadingText
  } else if (selectedOption) {
    triggerLabel = selectedOption.label
  } else if (emptyOption && !value) {
    triggerLabel = emptyOption.label
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid}
          className={cn(
            "w-full justify-between shadow-none",
            !selectedOption && !emptyOption && "text-muted-foreground",
            className
          )}
          disabled={disabled || loading}
        >
          <span className="truncate">
            {triggerLabel}
          </span>
          <div className="ml-2 flex items-center gap-1">
            {clearable && !emptyOption && selectedOption && !disabled && (
              <X
                className="h-4 w-4 shrink-0 opacity-50 hover:opacity-100"
                onClick={handleClear}
              />
            )}
            {isFetching || (open && searching) ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin opacity-50" />
            ) : (
              <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
            )}
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0"
        align="start"
        sideOffset={4}
        // As wide as the trigger, but never too narrow to read (a filter in a toolbar).
        style={{ width: 'max(var(--radix-popover-trigger-width), 14rem)' }}
      >
        <Command shouldFilter={false} className="w-full">
          <CommandInput
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            value={search}
            onValueChange={handleSearchChange}
          />
          <CommandList>
            <CommandEmpty>{getEmptyMessage()}</CommandEmpty>
            <CommandGroup>
              {emptyOption && !search && (
                <CommandItem
                  value="__empty__"
                  onSelect={() => {
                    if (value) onValueChange?.("")
                    handleOpenChange(false)
                  }}
                  className="cursor-pointer"
                >
                  <Check className={cn("mr-2 h-4 w-4 flex-shrink-0", value ? "opacity-0" : "opacity-100")} />
                  <span className="min-w-0 flex-1">{emptyOption.label}</span>
                </CommandItem>
              )}
              {filteredOptions.map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  onSelect={handleSelect}
                  disabled={option.disabled}
                  className={cn(
                    "cursor-pointer",
                    option.disabled && "cursor-not-allowed"
                  )}
                >
                  <Check
                    className={cn(
                      "mr-2 h-4 w-4 flex-shrink-0",
                      value === option.value ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <div className="flex-1 min-w-0">
                    {renderOption ? renderOption(option) : defaultRenderOption(option)}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
