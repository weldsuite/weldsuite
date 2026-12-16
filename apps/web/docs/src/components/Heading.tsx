import { useEffect, useRef, useState } from 'react'

import { CheckIcon, LinkIcon } from '@/components/icons'

type CopyState = 'idle' | 'copied' | 'failed'

const MESSAGES: Record<CopyState, string> = { idle: '', copied: 'Link copied', failed: 'Copy failed' }

/** A section heading, with a button that copies the link to it. */
export function Heading2({
  id,
  children,
  ...props
}: Readonly<React.ComponentPropsWithoutRef<'h2'>>) {
  const [state, setState] = useState<CopyState>('idle')
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  async function copyLink() {
    const url = `${window.location.origin}${window.location.pathname}#${id ?? ''}`
    window.clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(url)
      setState('copied')
    } catch {
      // No clipboard (not a secure page) or no permission: say so.
      setState('failed')
    }
    timer.current = window.setTimeout(() => setState('idle'), 2000)
  }

  return (
    <h2 id={id} {...props}>
      <span className="group relative inline-flex items-center gap-2">
        <span>{children}</span>
        {id && (
          <>
            <button
              type="button"
              onClick={() => void copyLink()}
              aria-label="Copy link to this section"
              data-state={state}
              className="flex min-h-6 min-w-6 shrink-0 cursor-pointer items-center justify-center rounded-md bg-surface-subtle p-1 text-tertiary-foreground opacity-0 transition duration-200 -translate-x-0.5 group-hover:translate-x-0 group-hover:opacity-100 focus-visible:translate-x-0 focus-visible:opacity-100 data-[state=copied]:opacity-100 data-[state=failed]:opacity-100 max-lg:hidden [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100"
            >
              {state === 'copied' ? <CheckIcon /> : <LinkIcon />}
            </button>
            {/* The live region (an output's role is status) sits outside the button, whose children are not announced. */}
            <output
              aria-live="polite"
              className="pointer-events-none absolute left-full ml-2 text-xs font-medium whitespace-nowrap text-tertiary-foreground opacity-0 transition-opacity duration-200 data-[shown]:opacity-100 max-lg:hidden"
              data-shown={state === 'idle' ? undefined : ''}
            >
              {MESSAGES[state]}
            </output>
          </>
        )}
      </span>
    </h2>
  )
}

/** A table that scrolls sideways on its own when it is wider than the page. */
export function Table(props: Readonly<React.ComponentPropsWithoutRef<'table'>>) {
  return (
    <div className="table-wrap">
      <table {...props} />
    </div>
  )
}
