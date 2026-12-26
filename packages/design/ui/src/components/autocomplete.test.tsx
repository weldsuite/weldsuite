import { useState } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { Autocomplete, type AutocompleteProps } from "./autocomplete"

const OPTIONS = [
  { value: "1", label: "Acme" },
  { value: "2", label: "Globex" },
]

function Harness({ initial = "", onValueChange, ...props }: AutocompleteProps & { initial?: string }) {
  const [value, setValue] = useState(initial)
  return (
    <Autocomplete
      aria-label="Supplier"
      options={OPTIONS}
      {...props}
      value={value}
      onValueChange={(next) => {
        setValue(next)
        onValueChange?.(next)
      }}
    />
  )
}

const trigger = () => screen.getByRole("combobox", { name: "Supplier" })

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= () => undefined
})

afterEach(cleanup)

describe("Autocomplete", () => {
  it("filters its own options and clears the chosen one when it is picked again", async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(<Harness initial="1" onValueChange={onValueChange} />)
    await user.click(trigger())
    await user.keyboard("acm")
    expect(screen.queryByRole("option", { name: "Globex" })).toBeNull()
    await user.click(screen.getByRole("option", { name: "Acme" }))
    expect(onValueChange).toHaveBeenCalledWith("")
  })

  it("with onSearchChange, hands over the text, shows the options as given and resets on close", async () => {
    const user = userEvent.setup()
    const onSearchChange = vi.fn()
    render(<Harness onSearchChange={onSearchChange} />)
    await user.click(trigger())
    await user.keyboard("z")
    expect(onSearchChange).toHaveBeenLastCalledWith("z")
    await user.click(screen.getByRole("option", { name: "Globex" }))
    expect(onSearchChange).toHaveBeenLastCalledWith("")
    expect(trigger().textContent).toContain("Globex")
  })

  it("says it is searching instead of no results", async () => {
    const user = userEvent.setup()
    render(<Harness options={[]} onSearchChange={vi.fn()} searching searchingText="Searching…" emptyText="Nothing found" />)
    await user.click(trigger())
    expect(screen.getByText("Searching…")).toBeTruthy()
    expect(screen.queryByText("Nothing found")).toBeNull()
  })

  it("with emptyOption, that row clears and picking the chosen one keeps it", async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(<Harness initial="1" emptyOption={{ label: "All suppliers" }} onValueChange={onValueChange} />)
    await user.click(trigger())
    await user.click(screen.getByRole("option", { name: "Acme" }))
    expect(onValueChange).not.toHaveBeenCalled()
    await user.click(trigger())
    await user.click(screen.getByRole("option", { name: "All suppliers" }))
    expect(onValueChange).toHaveBeenCalledWith("")
    expect(trigger().textContent).toContain("All suppliers")
  })
})
