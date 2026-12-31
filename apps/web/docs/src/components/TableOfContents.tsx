import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import clsx from 'clsx'

import { type Section } from '@/lib/sections'

/**
 * Resolves once the page has stopped scrolling: on `scrollend`, or after a
 * quiet 100ms where that event is missing or no scroll happens at all.
 */
function scrollSettled() {
  return new Promise<void>((resolve) => {
    let timeout = 0
    function finish() {
      window.clearTimeout(timeout)
      window.removeEventListener('scrollend', finish)
      window.removeEventListener('scroll', restart)
      resolve()
    }
    function restart() {
      window.clearTimeout(timeout)
      timeout = window.setTimeout(finish, 100)
    }
    window.addEventListener('scrollend', finish, { once: true })
    window.addEventListener('scroll', restart, { passive: true })
    restart()
  })
}

let latestScroll = 0

/**
 * Scrolls smoothly to a heading (at once for reduced motion), with the URL
 * and keyboard focus following, as a jump to an anchor does. Resolves once
 * the scroll has ended: true, or false when a newer one took over.
 */
async function scrollToHeading(router: ReturnType<typeof useRouter>, target: HTMLElement) {
  const request = ++latestScroll
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  // Through the router, which would otherwise take the new hash for a
  // navigation and jump there itself. Replaced, not pushed: Back leaves the
  // page rather than walking its sections.
  void router.navigate({ to: '.', hash: target.id, replace: true, resetScroll: false, hashScrollIntoView: false })
  const scrolling: unknown = target.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'start' })
  // Where scrolling returns a promise, Chrome resolves it early for the page
  // itself: wait for the scroll to settle as well.
  if (scrolling instanceof Promise) await scrolling
  await scrollSettled()
  if (request !== latestScroll) return false
  if (!target.hasAttribute('tabindex')) {
    target.setAttribute('tabindex', '-1')
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true })
  }
  target.focus({ preventScroll: true })
  return true
}

/** The heading a contents link points at, unless the click should do what a link does (new tab and so on). */
function headingFor(event: React.MouseEvent<HTMLAnchorElement>, id: string) {
  if (event.defaultPrevented || event.button !== 0) return null
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null
  return document.getElementById(id)
}

/**
 * The heading the reader is at: the last one scrolled past the header. A
 * click marks its heading at once and holds it while the page scrolls there.
 */
function useCurrentSection(tableOfContents: Array<Section>) {
  const router = useRouter()
  const [currentSection, setCurrentSection] = useState(tableOfContents[0]?.id)
  const scrollingTo = useRef(false)
  // A heading near the end may never reach the top: keep it marked while the
  // page sits at its bottom.
  const pinned = useRef<string | null>(null)
  const measure = useRef<() => void>(() => undefined)

  useEffect(() => {
    const ids = tableOfContents.flatMap((node) => [node.id, ...node.children.map((child) => child.id)])
    if (ids.length === 0) return

    measure.current = function onScroll() {
      if (scrollingTo.current) return
      let current = ids[0]
      for (const id of ids) {
        const element = document.getElementById(id)
        if (!element) continue
        const margin = Number.parseFloat(window.getComputedStyle(element).scrollMarginTop) || 0
        if (element.getBoundingClientRect().top - margin <= 10) {
          current = id
        } else {
          break
        }
      }
      if (pinned.current) {
        const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
        const top = document.getElementById(pinned.current)?.getBoundingClientRect().top ?? -1
        if (atBottom && top >= 0 && top < window.innerHeight) {
          current = pinned.current
        } else {
          pinned.current = null
        }
      }
      setCurrentSection(current)
    }

    // One measurement per frame, however fast the page scrolls.
    let frame = 0
    function onScrollFrame() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure.current)
    }

    window.addEventListener('scroll', onScrollFrame, { passive: true })
    measure.current()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScrollFrame)
    }
  }, [tableOfContents])

  const goTo = useCallback(async (target: HTMLElement) => {
    scrollingTo.current = true
    pinned.current = target.id
    setCurrentSection(target.id)
    // A newer click owns the hold until its own scroll ends.
    if (!(await scrollToHeading(router, target))) return
    scrollingTo.current = false
    measure.current()
  }, [router])

  return [currentSection, goTo] as const
}

/** The page's headings beside the article, the current one marked (wide screens). */
export function TableOfContents({
  tableOfContents,
}: Readonly<{
  tableOfContents: Array<Section>
}>) {
  const [currentSection, goTo] = useCurrentSection(tableOfContents)
  if (tableOfContents.length === 0) return null

  function onClick(event: React.MouseEvent<HTMLAnchorElement>, id: string) {
    const target = headingFor(event, id)
    if (!target) return
    event.preventDefault()
    void goTo(target)
  }

  return (
    <nav aria-labelledby="on-this-page-title" className="sticky top-[calc(var(--site-header-height)+40px)] mt-10">
      <div className="flex h-8 items-center">
        <h2 id="on-this-page-title" className="text-overline text-accent-foreground">
          On this page
        </h2>
      </div>
      <ul className="mt-0.5 flex flex-col">
        {tableOfContents.flatMap((section) => [
          <li key={section.id}>
            <a
              href={`#${section.id}`}
              onClick={(event) => onClick(event, section.id)}
              aria-current={section.id === currentSection ? 'location' : undefined}
              className={clsx(
                'relative -mx-2 flex w-full rounded-md px-2 py-1.5 text-start text-sm/5 transition-colors duration-400 hover:text-accent-foreground hover:duration-150',
                section.id === currentSection ? 'text-primary-foreground' : 'text-caption-foreground',
              )}
            >
              {section.title}
            </a>
          </li>,
          ...section.children.map((subsection) => (
            <li key={subsection.id}>
              <a
                href={`#${subsection.id}`}
                onClick={(event) => onClick(event, subsection.id)}
                aria-current={subsection.id === currentSection ? 'location' : undefined}
                className={clsx(
                  'relative -mx-2 flex w-full rounded-md px-2 py-1.5 text-start text-sm/5 transition-colors duration-400 hover:text-accent-foreground hover:duration-150',
                  subsection.id === currentSection ? 'text-primary-foreground' : 'text-caption-foreground',
                )}
              >
                <span aria-hidden="true" className="absolute top-0 left-4 h-full w-px bg-subtle-stroke" />
                <span
                  aria-hidden="true"
                  className={clsx(
                    'absolute top-1/2 left-4 h-5 w-px -translate-y-1/2 bg-primary-foreground transition-opacity duration-400',
                    subsection.id === currentSection ? 'opacity-100' : 'opacity-0',
                  )}
                />
                <span className="ml-6">{subsection.title}</span>
              </a>
            </li>
          )),
        ])}
      </ul>
    </nav>
  )
}

/** The page's sections at the top of the article (narrow screens). */
export function InlineTableOfContents({
  tableOfContents,
}: Readonly<{
  tableOfContents: Array<Section>
}>) {
  const router = useRouter()
  if (tableOfContents.length === 0) return null

  return (
    <nav
      aria-labelledby="in-this-article-title"
      className="mt-10 border-y border-subtle-stroke py-6 xl:hidden"
    >
      <h2 id="in-this-article-title" className="text-overline leading-5 text-accent-foreground">
        In this article
      </h2>
      <ul className="mt-2 flex flex-col">
        {tableOfContents.map((section) => (
          <li key={section.id}>
            <a
              href={`#${section.id}`}
              onClick={(event) => {
                const target = headingFor(event, section.id)
                if (!target) return
                event.preventDefault()
                void scrollToHeading(router, target)
              }}
              className="-ml-2 inline-flex w-fit rounded-md px-2 py-1.5 text-sm text-caption-foreground transition-colors duration-400 hover:text-accent-foreground hover:duration-150"
            >
              {section.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
