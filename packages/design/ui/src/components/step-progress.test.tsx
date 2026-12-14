import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { StepProgress } from "./step-progress"

let reduceMotion = false
let frames = new Map<number, FrameRequestCallback>()
let nextFrame = 0
let clock = 0

beforeEach(() => {
  reduceMotion = false
  frames = new Map()
  nextFrame = 0
  clock = 0
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: reduceMotion && query.includes("reduce"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame += 1
    frames.set(nextFrame, callback)
    return nextFrame
  })
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id))
  vi.spyOn(performance, "now").mockImplementation(() => clock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Run `count` animation frames, 100 ms apart. */
function runFrames(count: number) {
  for (let i = 0; i < count; i++) {
    const pending = [...frames.values()]
    frames.clear()
    clock += 100
    act(() => pending.forEach((callback) => callback(clock)))
  }
}

/** How full each segment is, from its bar's translateX (0 = empty, 1 = full). */
function fills(): number[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-slot="step-progress-segment"] > div')).map(
    (bar) => 1 + Number.parseFloat(/translateX\((-?[\d.]+)%\)/.exec(bar.style.transform)?.[1] ?? "-100") / 100,
  )
}

describe("StepProgress", () => {
  it("is a progress bar with one segment per step", () => {
    render(<StepProgress steps={3} completed={1} label="Setting up Acme" valueText="2 of 3" />)

    const bar = screen.getByRole("progressbar", { name: "Setting up Acme" })
    expect(bar.getAttribute("aria-valuemin")).toBe("0")
    expect(bar.getAttribute("aria-valuemax")).toBe("3")
    expect(bar.getAttribute("aria-valuenow")).toBe("1")
    expect(bar.getAttribute("aria-valuetext")).toBe("2 of 3")
    expect(fills()).toHaveLength(3)
  })

  it("fills the running step slowly, short of full, until it finishes", () => {
    const { rerender } = render(<StepProgress steps={3} completed={1} stepSeconds={1} label="Setup" />)

    runFrames(30)
    const [first, running, next] = fills()
    expect(first).toBe(1)
    expect(running).toBeGreaterThan(0.5)
    expect(running).toBeLessThan(0.91)
    expect(next).toBe(0)

    rerender(<StepProgress steps={3} completed={3} stepSeconds={1} label="Setup" />)
    runFrames(40)
    expect(fills()).toEqual([1, 1, 1])
    // Settled: no more frames are asked for.
    expect(frames.size).toBe(0)
  })

  it("starts a step's segment over when it goes back", () => {
    const { rerender } = render(<StepProgress steps={3} completed={2} stepSeconds={1} label="Setup" />)
    runFrames(30)

    rerender(<StepProgress steps={3} completed={1} stepSeconds={1} label="Setup" />)
    runFrames(1)
    expect(fills()[2]).toBe(0)
  })

  it("keeps the bar within its steps", () => {
    render(<StepProgress steps={2} completed={5} label="Setup" />)
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("2")
  })

  it("shows the running step half full, without moving, when motion is reduced", () => {
    reduceMotion = true
    render(<StepProgress steps={3} completed={1} label="Setup" />)

    expect(fills()).toEqual([1, 0.5, 0])
    expect(frames.size).toBe(0)
  })
})
