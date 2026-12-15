"use client"

import * as React from "react"

import { cn } from "../lib/utils"

/** How far a running step fills (of its segment) while it waits to finish. */
const RUNNING_CEILING = 0.9
/** How fast a segment catches up when its step finishes, per second. */
const CATCH_UP_RATE = 7

function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = React.useState(false)
  React.useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    setReduce(query.matches)
    const onChange = () => setReduce(query.matches)
    query.addEventListener("change", onChange)
    return () => query.removeEventListener("change", onChange)
  }, [])
  return reduce
}

/**
 * Where the bar stands, in steps (0 to `steps`). The running step's segment
 * creeps towards 90%, slowing down, over about `stepSeconds`, and catches up
 * quickly when the step finishes, so the bar keeps moving without jumping.
 * With reduced motion it shows the running step half full instead.
 */
function useStepPosition(steps: number, completed: number, stepSeconds: number): number {
  const reduce = usePrefersReducedMotion()
  const done = Math.min(Math.max(completed, 0), steps)
  const ceiling = done >= steps ? steps : done + RUNNING_CEILING
  const [position, setPosition] = React.useState(done)
  const positionRef = React.useRef(done)

  React.useEffect(() => {
    if (reduce) {
      positionRef.current = done >= steps ? steps : done + 0.5
      setPosition(positionRef.current)
      return
    }
    const creepRate = Math.log(10) / Math.max(stepSeconds, 0.1)
    let frame = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1)
      last = now
      const current = positionRef.current
      // A step went back (a retry): start that step's segment over.
      const rate = current < done ? CATCH_UP_RATE : creepRate
      let next = current > ceiling + 0.001 ? done : current + (ceiling - current) * (1 - Math.exp(-dt * rate))
      const settled = done >= steps && steps - next < 0.001
      if (settled) next = steps
      positionRef.current = next
      setPosition(next)
      if (!settled) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [reduce, done, steps, ceiling, stepSeconds])

  return position
}

interface StepProgressProps extends Omit<React.ComponentProps<"div">, "children"> {
  /** How many steps there are: one segment each. */
  steps: number
  /** How many steps are finished; the one after them is running. `steps` when all are. */
  completed: number
  /** About how long a step takes, in seconds: the running segment fills over that long. */
  stepSeconds?: number
  /** The accessible name of the bar. */
  label: string
  /** The accessible value, e.g. "2 of 3". */
  valueText?: string
}

/**
 * A progress bar in one segment per step, for a task that runs through a few
 * known steps (setting up a workspace, an import). The running step's segment
 * keeps filling slowly until the step finishes.
 */
function StepProgress({
  steps,
  completed,
  stepSeconds = 8,
  label,
  valueText,
  className,
  ...props
}: StepProgressProps) {
  const position = useStepPosition(steps, completed, stepSeconds)
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={steps}
      aria-valuenow={Math.min(Math.max(completed, 0), steps)}
      aria-valuetext={valueText}
      data-slot="step-progress"
      className={cn("flex w-full gap-1.5", className)}
      {...props}
    >
      {Array.from({ length: steps }, (_, index) => {
        const fill = Math.min(Math.max(position - index, 0), 1)
        return (
          <div
            key={index}
            data-slot="step-progress-segment"
            className="bg-muted relative h-1.5 flex-1 overflow-hidden rounded-full"
          >
            <div
              className="bg-primary h-full w-full rounded-full motion-reduce:transition-transform motion-reduce:duration-300"
              style={{ transform: `translateX(${(fill - 1) * 100}%)` }}
            />
          </div>
        )
      })}
    </div>
  )
}

export { StepProgress }
export type { StepProgressProps }
