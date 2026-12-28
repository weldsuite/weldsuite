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
})
