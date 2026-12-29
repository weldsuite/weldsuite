"use client"

import * as React from "react"

import { dateInFigures, dateToIso, dateToRead, dateTypingHint, isoToDate, parseDateText } from "../lib/date-text"
import { cn } from "../lib/utils"
import { DEFAULT_UI_LABELS, useUiLabels } from "../providers/ui-labels-provider"
import { Calendar } from "./calendar"
import { Popover, PopoverAnchor, PopoverContent } from "./popover"

type DateInputProps = React.ComponentProps<"input">

/** How far the calendar's year menu reaches, both ways, when `min` and `max` don't say. */
const FIRST_MONTH = new Date(1900, 0)
const yearsAhead = (years: number) => new Date(new Date().getFullYear() + years, 11)

/** The month to open an empty field's calendar at: this one, or the nearest with a day to pick. */
function nearestMonth(first: Date | undefined, last: Date | undefined): Date {
  const today = new Date()
  if (first && first > today) return first
  return last && last < today ? last : today
}

/** The strip at the field's end with the calendar icon, in px. */
const ICON_STRIP = 32
const CALENDAR_ICON = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#888" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4M16 2v4M3 10h18"/><rect width="18" height="18" x="3" y="4" rx="2"/></svg>',
)}")`

/** The browser's own words for a date outside `min` and `max`, or '' when it is fine. */
function rangeMessage(iso: string, min: DateInputProps["min"], max: DateInputProps["max"]): string {
  if (!iso || (!min && !max)) return ""
  const probe = document.createElement("input")
  probe.type = "date"
  if (min) probe.min = String(min)
  if (max) probe.max = String(max)
  probe.value = iso
  return probe.validationMessage
}

/** The event a date field's handlers expect: its target has the field's `name` and its "YYYY-MM-DD" `value`. */
function fieldEvent<E>(type: string, target: HTMLInputElement, source?: React.SyntheticEvent): E {
  return {
    type,
    target,
    currentTarget: target,
    nativeEvent: source?.nativeEvent,
    preventDefault: () => source?.preventDefault(),
    stopPropagation: () => source?.stopPropagation(),
    persist: () => undefined,
  } as E
}

/**
 * A date field in the app's language (`UiLabels.locale`) and the user's
 * date format (`UiLabels.dateStyle`), in place of
 * `<input type="date">`, which always follows the browser's. It takes the same
 * props and gives the same "YYYY-MM-DD" values, to `onChange`, to a form and
 * through its ref, so it works with React Hook Form's `register` too. `Input`
 * renders it for `type="date"`; use it directly for a field with its own look
 * (it brings no styles but the calendar icon). Any `type` it gets is ignored.
 *
 * It shows the date in words (or the user's format) and, while it has the focus, in figures to type
 * over. The calendar opens from the icon, with Alt + ArrowDown, and with a tap
 * on a touch screen. Without a `UiLabelsProvider` there is no app language, and
 * it is the browser's own field.
 */
function DateInput(props: Readonly<DateInputProps>) {
  const labels = useUiLabels()
  return labels === DEFAULT_UI_LABELS ? <input {...props} type="date" /> : <LocalizedDateInput {...props} />
}

function LocalizedDateInput({
  ref,
  name,
  form,
  value,
  defaultValue,
  min,
  max,
  onChange,
  onFocus,
  onBlur,
  onClick,
  onKeyDown,
  placeholder,
  className,
  style,
  disabled,
  readOnly,
  required,
  ...props
}: Readonly<DateInputProps>) {
  const labels = useUiLabels()
  const dateStyle = labels.dateStyle ?? { locale: labels.locale }
  const visible = React.useRef<HTMLInputElement>(null)
  const field = React.useRef<HTMLInputElement | null>(null)
  /** The node that already has our setter: a new `ref` detaches and attaches the same node, and wrapping it twice would make the setter call itself. */
  const connected = React.useRef<HTMLInputElement | null>(null)
  /** Sets the field's value without `ownValue` hearing of it. */
  const writeField = React.useRef<(iso: string) => void>(() => undefined)
  const calendarId = React.useId()

  // Without `value` the field keeps its own, which code may also set through the ref (`register`, `reset`).
  const [ownValue, setOwnValue] = React.useState(String(defaultValue ?? ""))
  const iso = (value === undefined ? ownValue : String(value ?? "")).slice(0, 10)
  const [focused, setFocused] = React.useState(false)
  /** The text being typed, and the value it stands for; dropped when the value changes some other way. */
  const [draft, setDraft] = React.useState<{ text: string; iso: string } | null>(null)
  const [open, setOpen] = React.useState(false)
  const leftByClick = React.useRef(false)

  const connectField = React.useCallback((node: HTMLInputElement | null) => {
    if (node && connected.current !== node) {
      connected.current = node
      const descriptor =
        Object.getOwnPropertyDescriptor(node, "value") ?? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")
      writeField.current = (next) => descriptor?.set?.call(node, next)
      Object.defineProperty(node, "value", {
        configurable: true,
        enumerable: true,
        get: () => descriptor?.get?.call(node) as string,
        set: (next: unknown) => {
          const text = String(next ?? "")
          writeField.current(text)
          setOwnValue(text)
        },
      })
      node.focus = (options) => visible.current?.focus(options)
      node.select = () => visible.current?.select()
      node.blur = () => visible.current?.blur()
      node.click = () => visible.current?.click()
    }
    field.current = node
  }, [])
  const setField = React.useCallback(
    (node: HTMLInputElement | null) => {
      connectField(node)
      if (typeof ref === "function") return ref(node)
      if (ref) ref.current = node
      return undefined
    },
    [connectField, ref],
  )

  React.useLayoutEffect(() => {
    writeField.current(iso)
  }, [iso])
  React.useEffect(() => {
    visible.current?.setCustomValidity(rangeMessage(iso, min, max))
  }, [iso, min, max])

  const commit = (next: string, source?: React.SyntheticEvent) => {
    if (next === iso || !field.current) return
    writeField.current(next)
    setOwnValue(next)
    onChange?.(fieldEvent("change", field.current, source))
  }
  const leave = (source?: React.SyntheticEvent) => {
    setFocused(false)
    setDraft(null)
    if (field.current) onBlur?.(fieldEvent("blur", field.current, source))
  }
  const openCalendar = () => {
    if (!disabled && !readOnly) setOpen(true)
  }

  const figures = dateInFigures(iso, dateStyle)
  let text = focused ? figures : dateToRead(iso, dateStyle)
  if (focused && draft?.iso === iso) text = draft.text

  const date = isoToDate(iso)
  const first = isoToDate(String(min ?? ""))
  const last = isoToDate(String(max ?? ""))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <input ref={setField} type="hidden" name={name} form={form} disabled={disabled} defaultValue={iso} />
      <PopoverAnchor asChild>
        <input
          autoComplete="off"
          size={14}
          {...props}
          ref={visible}
          form={form}
          type="text"
          role="combobox"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? calendarId : undefined}
          value={text}
          placeholder={placeholder ?? dateTypingHint(dateStyle)}
          disabled={disabled}
          readOnly={readOnly}
          required={required}
          className={cn(className, "bg-no-repeat pr-8")}
          style={{ backgroundImage: CALENDAR_ICON, backgroundPosition: "right 0.625rem center", backgroundSize: "1rem", ...style }}
          onChange={(event) => {
            const typed = event.target.value
            const next = typed.trim() === "" ? "" : (parseDateText(typed, dateStyle) ?? iso)
            setDraft({ text: typed, iso: next })
            commit(next, event)
          }}
          onFocus={(event) => {
            setFocused(true)
            onFocus?.(event)
          }}
          onBlur={(event) => {
            // Into the calendar is still in the field.
            if (!open) leave(event)
          }}
          onClick={(event) => {
            onClick?.(event)
            const touched = (event.nativeEvent as PointerEvent).pointerType === "touch"
            const { right, width } = event.currentTarget.getBoundingClientRect()
            if (touched || (width > 0 && event.detail > 0 && event.clientX > right - ICON_STRIP)) openCalendar()
          }}
          onKeyDown={(event) => {
            if (event.altKey && event.key === "ArrowDown") {
              event.preventDefault()
              openCalendar()
              return
            }
            onKeyDown?.(event)
          }}
        />
      </PopoverAnchor>
      <PopoverContent
        id={calendarId}
        align="start"
        className="w-auto p-0"
        onInteractOutside={() => {
          leftByClick.current = true
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (leftByClick.current && document.activeElement !== visible.current) leave()
          else visible.current?.focus({ preventScroll: true })
          leftByClick.current = false
        }}
      >
        <Calendar
          mode="single"
          selected={date}
          defaultMonth={date ?? nearestMonth(first, last)}
          captionLayout="dropdown"
          startMonth={first ?? FIRST_MONTH}
          endMonth={last ?? yearsAhead(20)}
          disabled={[...(first ? [{ before: first }] : []), ...(last ? [{ after: last }] : [])]}
          onSelect={(next) => {
            // Picking the selected day again clears the date, unless there must be one.
            if (next || !required) commit(next ? dateToIso(next) : "")
            setDraft(null)
            setOpen(false)
          }}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  )
}

export { DateInput }
