import * as React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { DEFAULT_UI_LABELS, UiLabelsProvider } from "../providers/ui-labels-provider"
import { Input } from "./input"

afterEach(cleanup)

function dutch(children: React.ReactNode) {
  return render(<UiLabelsProvider labels={{ ...DEFAULT_UI_LABELS, locale: "nl-NL" }}>{children}</UiLabelsProvider>)
}

function Controlled({ initial = "", onValue, ...props }: { initial?: string; onValue?: (value: string) => void } & React.ComponentProps<"input">) {
  const [value, setValue] = React.useState(initial)
  return (
    <>
      <Input
        {...props}
        type="date"
        aria-label="Datum"
        value={value}
        onChange={(event) => {
          setValue(event.target.value)
          onValue?.(event.target.value)
        }}
      />
      <button type="button" onClick={() => setValue("2030-01-02")}>
        Zet
      </button>
    </>
  )
}

const field = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Datum" })

describe("DateInput", () => {
  it("shows the date in the app's language, and in figures while editing", () => {
    dutch(<Controlled initial="2026-12-27" />)
    expect(field().value).toBe("27 dec 2026")
    fireEvent.focus(field())
    expect(field().value).toBe("27-12-2026")
    fireEvent.blur(field())
    expect(field().value).toBe("27 dec 2026")
    expect(field().placeholder).toBe("dd-mm-jjjj")
  })

  it("gives a typed date as YYYY-MM-DD, and nothing for half a date", async () => {
    const onValue = vi.fn()
    const user = userEvent.setup()
    dutch(<Controlled onValue={onValue} />)
    await user.type(field(), "3-4-2")
    expect(onValue).not.toHaveBeenCalled()
    await user.clear(field())
    await user.type(field(), "3-4-2026")
    expect(field().value).toBe("3-4-2026")
    expect(onValue).toHaveBeenLastCalledWith("2026-04-03")
    await user.tab()
    expect(field().value).toBe("3 apr 2026")
  })

  it("goes back to the date it had when the text is not a date", async () => {
    const user = userEvent.setup()
    dutch(<Controlled initial="2026-12-27" />)
    await user.type(field(), "x")
    await user.tab()
    expect(field().value).toBe("27 dec 2026")
  })

  it("can be emptied, and follows a value set elsewhere", async () => {
    const onValue = vi.fn()
    const user = userEvent.setup()
    dutch(<Controlled initial="2026-12-27" onValue={onValue} />)
    await user.clear(field())
    expect(onValue).toHaveBeenLastCalledWith("")
    await user.click(screen.getByRole("button", { name: "Zet" }))
    expect(field().value).toBe("2 jan 2030")
  })

  it("picks a day from the calendar and keeps the focus in the field", async () => {
    const onValue = vi.fn()
    const onBlur = vi.fn()
    const user = userEvent.setup()
    dutch(<Controlled initial="2026-12-27" onValue={onValue} onBlur={onBlur} min="2026-12-10" />)
    await user.click(field())
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}")
    const calendar = await screen.findByRole("dialog")
    expect(within(calendar).getByRole<HTMLButtonElement>("button", { name: /December 9th/ }).disabled).toBe(true)
    await user.click(within(calendar).getByRole("button", { name: /December 15th/ }))
    expect(onValue).toHaveBeenLastCalledWith("2026-12-15")
    await waitFor(() => expect(document.activeElement).toBe(field()))
    expect(onBlur).not.toHaveBeenCalled()
    await user.tab()
    expect(onBlur).toHaveBeenCalledOnce()
  })

  it("works through a ref the way a form library does: name, value and focus", () => {
    const ref = React.createRef<HTMLInputElement>()
    const onChange = vi.fn((event: React.ChangeEvent<HTMLInputElement>) => [event.target.name, event.target.value])
    const onBlur = vi.fn((event: React.FocusEvent<HTMLInputElement>) => [event.type, event.target.name])
    const { container } = dutch(
      <form>
        <Input type="date" aria-label="Datum" name="due" ref={ref} onChange={onChange} onBlur={onBlur} />
      </form>,
    )
    React.act(() => {
      ref.current!.value = "2026-05-06"
    })
    expect(field().value).toBe("6 mei 2026")

    React.act(() => ref.current!.focus())
    expect(document.activeElement).toBe(field())
    fireEvent.change(field(), { target: { value: "2026-07-08" } })
    fireEvent.blur(field())
    expect(onChange).toHaveReturnedWith(["due", "2026-07-08"])
    expect(onBlur).toHaveReturnedWith(["blur", "due"])
    expect(new FormData(container.querySelector("form")!).get("due")).toBe("2026-07-08")
    expect(ref.current!.value).toBe("2026-07-08")
  })

  it("is the browser's own field where the app sets no language", () => {
    render(<Input type="date" aria-label="Datum" defaultValue="2026-12-27" />)
    expect(screen.getByLabelText("Datum").getAttribute("type")).toBe("date")
  })

  it("opens the calendar from the icon and with a tap, not from the rest of the field", async () => {
    dutch(<Controlled />)
    vi.spyOn(field(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32))
    fireEvent.click(field(), { clientX: 20, detail: 1 })
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.click(field(), { clientX: 190, detail: 1 })
    expect(await screen.findByRole("dialog")).toBeTruthy()
    cleanup()

    dutch(<Controlled />)
    const tap = new MouseEvent("click", { bubbles: true })
    Object.defineProperty(tap, "pointerType", { value: "touch" })
    fireEvent(field(), tap)
    expect(await screen.findByRole("dialog")).toBeTruthy()
  })

  it("does not open the calendar of a field that is read only", () => {
    const onKeyDown = vi.fn()
    dutch(<Controlled readOnly onKeyDown={onKeyDown} />)
    fireEvent.keyDown(field(), { key: "ArrowDown", altKey: true })
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(onKeyDown).toHaveBeenCalledOnce()
  })

  it.each([
    ["min", String(new Date().getFullYear() + 5)],
    ["max", "2001"],
  ])("opens an empty field's calendar at the nearest day it takes (%s)", async (side, year) => {
    dutch(<Controlled {...{ [side]: `${year}-05-01` }} />)
    fireEvent.keyDown(field(), { key: "ArrowDown", altKey: true })
    const calendar = await screen.findByRole("dialog")
    expect(within(calendar).getAllByRole<HTMLSelectElement>("combobox").map((menu) => menu.value)).toContain(year)
  })

  it("clears the date when its day is picked again, unless there must be one", async () => {
    const pickAgain = async () => {
      fireEvent.keyDown(field(), { key: "ArrowDown", altKey: true })
      const calendar = await screen.findByRole("dialog")
      fireEvent.click(within(calendar).getByRole("button", { name: /December 27th/ }))
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    }
    dutch(<Controlled initial="2026-12-27" required />)
    await pickAgain()
    expect(field().value).toBe("27-12-2026")
    cleanup()

    dutch(<Controlled initial="2026-12-27" />)
    await pickAgain()
    expect(field().value).toBe("")
  })

  it("leaves the field when the calendar closes with a click elsewhere", async () => {
    const onBlur = vi.fn()
    const user = userEvent.setup()
    dutch(<Controlled initial="2026-12-27" onBlur={onBlur} />)
    await user.click(field())
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}")
    await screen.findByRole("dialog")
    await user.click(screen.getByRole("button", { name: "Zet", hidden: true }))
    await waitFor(() => expect(onBlur).toHaveBeenCalledOnce())
    expect(field().value).toBe("2 jan 2030")
  })

  it("passes focus, select and blur on to the field you see, and takes a ref function", () => {
    const ref = vi.fn()
    dutch(<Input type="date" aria-label="Datum" defaultValue="2026-12-27" min="2026-01-01" max="2026-12-31" ref={ref} />)
    const node = ref.mock.calls[0]![0] as HTMLInputElement
    expect(node.value).toBe("2026-12-27")
    React.act(() => node.click())
    expect(screen.queryByRole("dialog")).toBeNull()
    React.act(() => node.focus())
    React.act(() => node.select())
    expect(document.activeElement).toBe(field())
    expect(field().selectionEnd).toBe("27-12-2026".length)
    React.act(() => node.blur())
    expect(document.activeElement).not.toBe(field())
  })

  it("keeps working when a new ref function takes the same field again", () => {
    const node: { current: HTMLInputElement | null } = { current: null }
    const input = () => (
      <Input
        type="date"
        aria-label="Datum"
        defaultValue="2026-12-27"
        ref={(element) => {
          node.current = element
        }}
      />
    )
    const { rerender } = render(input())
    rerender(input())
    React.act(() => {
      node.current!.value = "2030-01-02"
    })
    expect(node.current!.value).toBe("2030-01-02")
  })
})
