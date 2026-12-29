import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { SuggestInput, type SuggestInputProps } from "./suggest-input"

const OPTIONS = [
  { value: "1", label: "Acme" },
  { value: "2", label: "Acorn", disabled: true },
  { value: "3", label: "Acre" },
]

function setup(props: Partial<SuggestInputProps> = {}) {
  const onSearch = vi.fn(async (query: string) =>
    OPTIONS.filter((option) => option.label.toLowerCase().startsWith(query.toLowerCase()))
  )
  const onPick = vi.fn()
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault())
  render(
    <form onSubmit={onSubmit}>
      <SuggestInput
        aria-label="Name"
        suggestionsLabel="Companies"
        debounceMs={0}
        onSearch={onSearch}
        onPick={onPick}
        {...props}
      />
      <button type="submit">Save</button>
    </form>
  )
  return { onSearch, onPick, onSubmit, user: userEvent.setup(), field: screen.getByRole<HTMLInputElement>("combobox", { name: "Name" }) }
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= () => undefined
})

afterEach(cleanup)

describe("SuggestInput", () => {
  it("suggests while typing and hands over the row that is clicked", async () => {
    const { user, field, onPick } = setup()
    await user.type(field, "ac")
    await user.click(await screen.findByRole("option", { name: "Acre" }))
    expect(onPick).toHaveBeenCalledWith(OPTIONS[2])
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(document.activeElement).toBe(field)
  })

  it("submits the typed text with Enter while no row is highlighted", async () => {
    const { user, field, onPick, onSubmit } = setup()
    await user.type(field, "ac")
    await screen.findByRole("listbox", { name: "Companies" })
    expect(field.getAttribute("aria-activedescendant")).toBeNull()
    await user.keyboard("{Enter}")
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onPick).not.toHaveBeenCalled()
  })

  it("picks with the arrow keys and Enter, past a row that can't be picked", async () => {
    const { user, field, onPick, onSubmit } = setup()
    await user.type(field, "ac")
    await screen.findByRole("listbox")
    await user.keyboard("{ArrowDown}{ArrowDown}")
    const row = screen.getByRole("option", { name: "Acre" })
    expect(row.getAttribute("aria-selected")).toBe("true")
    expect(field.getAttribute("aria-activedescendant")).toBe(row.id)
    await user.keyboard("{Enter}")
    expect(onPick).toHaveBeenCalledWith(OPTIONS[2])
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("closes with Escape and opens again with the arrow down", async () => {
    const { user, field } = setup()
    await user.type(field, "ac")
    await screen.findByRole("listbox")
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(field.value).toBe("ac")
    await user.keyboard("{ArrowDown}")
    expect((await screen.findByRole("option", { name: "Acme" })).getAttribute("aria-selected")).toBe("true")
  })

  it("shows no list for too little text, for no results or when the search fails", async () => {
    const onSearch = vi.fn<SuggestInputProps["onSearch"]>().mockResolvedValueOnce([]).mockRejectedValue(new Error("down"))
    const { user, field } = setup({ onSearch })
    await user.type(field, "a")
    expect(onSearch).not.toHaveBeenCalled()
    await user.type(field, "x")
    await waitFor(() => expect(onSearch).toHaveBeenCalledTimes(1))
    await user.type(field, "y")
    await waitFor(() => expect(onSearch).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(field.value).toBe("axy")
  })

  it("drops an answer to an earlier search, and one that arrives after leaving the field", async () => {
    const answers: ((options: typeof OPTIONS) => void)[] = []
    const onSearch = vi.fn(() => new Promise<typeof OPTIONS>((resolve) => answers.push(resolve)))
    const { field } = setup({ onSearch })
    fireEvent.focus(field)
    fireEvent.change(field, { target: { value: "ac" } })
    await waitFor(() => expect(answers).toHaveLength(1))
    fireEvent.change(field, { target: { value: "acr" } })
    await waitFor(() => expect(answers).toHaveLength(2))
    answers[1]?.([OPTIONS[2]!])
    await screen.findByRole("option", { name: "Acre" })
    answers[0]?.(OPTIONS)
    await Promise.resolve()
    expect(screen.queryByRole("option", { name: "Acme" })).toBeNull()

    fireEvent.change(field, { target: { value: "acm" } })
    await waitFor(() => expect(answers).toHaveLength(3))
    fireEvent.blur(field)
    answers[2]?.([OPTIONS[0]!])
    await Promise.resolve()
    expect(screen.queryByRole("listbox")).toBeNull()
  })
})
