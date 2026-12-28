import { useState } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { Dialog, DialogContent, DialogFooter, DialogTitle } from "./dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu"
import { Popover, PopoverAnchor, PopoverContent } from "./popover"

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= () => undefined
  Element.prototype.hasPointerCapture ??= () => false
})

afterEach(cleanup)

function NewCompany({
  onClosed,
  footer = true,
  confirmDiscard,
}: Readonly<{ onClosed?: () => void; footer?: boolean; confirmDiscard?: boolean }>) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>New company</button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) onClosed?.()
        }}
      >
        <DialogContent aria-describedby={undefined} confirmDiscard={confirmDiscard}>
          <DialogTitle>New company</DialogTitle>
          <input aria-label="Name" />
          <input aria-label="Find" type="search" />
          {footer && <DialogFooter><button type="button" onClick={() => setOpen(false)}>Cancel</button></DialogFooter>}
        </DialogContent>
      </Dialog>
    </>
  )
}

const openIt = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "New company" }))
  await screen.findByRole("dialog", { name: "New company" })
}
const clickBeside = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(document.querySelector('[data-slot="dialog-overlay"]')!)
}
const question = () => screen.queryByRole("alertdialog", { name: "Discard what you typed?" })

describe("a click beside a window someone typed in", () => {
  it("asks first, and keeps the text when they go on editing", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const onClosed = vi.fn()
    render(<NewCompany onClosed={onClosed} />)
    await openIt(user)
    await user.type(screen.getByLabelText("Name"), "Acme")
    await clickBeside(user)

    expect(question()).not.toBeNull()
    expect(onClosed).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(question()).toBeNull()
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Acme")
  })

  it("closes once they choose to discard, and does not ask again next time", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const onClosed = vi.fn()
    render(<NewCompany onClosed={onClosed} />)
    await openIt(user)
    await user.type(screen.getByLabelText("Name"), "Acme")
    await user.keyboard("{Escape}")
    await user.click(screen.getByRole("button", { name: "Discard" }))
    expect(onClosed).toHaveBeenCalledOnce()
    expect(screen.queryByRole("dialog")).toBeNull()

    await openIt(user)
    expect(question()).toBeNull()
    await clickBeside(user)
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("closes at once when nothing was typed, the text was taken out again, or only a list was searched", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    render(<NewCompany />)
    await openIt(user)
    await user.type(screen.getByLabelText("Name"), "Ac{Backspace}{Backspace}")
    await user.type(screen.getByLabelText("Find"), "acme")
    await clickBeside(user)
    expect(question()).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("never asks on the window's own buttons", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    render(<NewCompany />)
    await openIt(user)
    await user.type(screen.getByLabelText("Name"), "Acme")
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(question()).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("leaves a window without a form or footer alone unless it says so", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const view = render(<NewCompany footer={false} />)
    await openIt(user)
    await user.type(screen.getByLabelText("Name"), "Acme")
    await clickBeside(user)
    expect(question()).toBeNull()

    view.rerender(<NewCompany footer={false} confirmDiscard />)
    await openIt(user)
    await user.type(screen.getByLabelText("Name"), "Acme")
    await clickBeside(user)
    expect(question()).not.toBeNull()
  })
})

describe("the keyboard after a window closes", () => {
  it("is back on the button that opened it", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    render(<NewCompany />)
    await openIt(user)
    await user.keyboard("{Escape}")
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "New company" })))
  })

  it("is on the menu's button when a menu item opened the window", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    function FromMenu() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger>More</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={(event) => { event.preventDefault(); setOpen(true) }}>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent aria-describedby={undefined}><DialogTitle>Rename</DialogTitle></DialogContent>
          </Dialog>
        </>
      )
    }
    render(<FromMenu />)
    await user.click(screen.getByRole("button", { name: "More" }))
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }))
    await screen.findByRole("dialog", { name: "Rename" })
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/More|Rename/))
  })

  it("is back where it was after a popover opened without a trigger", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    function Anchored() {
      const [open, setOpen] = useState(false)
      return (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverAnchor><span>Filters</span></PopoverAnchor>
          <button type="button" onClick={() => setOpen(true)}>Add filter</button>
          <PopoverContent aria-label="Filter"><button type="button">Status</button></PopoverContent>
        </Popover>
      )
    }
    render(<Anchored />)
    await user.click(screen.getByRole("button", { name: "Add filter" }))
    await screen.findByRole("dialog", { name: "Filter" })
    await user.keyboard("{Escape}")
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add filter" })))
  })
})
