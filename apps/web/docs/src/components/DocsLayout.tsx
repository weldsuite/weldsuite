import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { pages } from 'virtual:docs-pages'

import { DocLink } from '@/components/DocLink'
import { ArrowRightIcon, FrownIcon, PageIcon, SmileIcon } from '@/components/icons'
import { Line } from '@/components/Line'
import { InlineTableOfContents, TableOfContents } from '@/components/TableOfContents'
import { appLogo, locate, type NavLink, sectionPages } from '@/lib/navigation'
import { type Page } from '@/lib/pages'
import { usePathname } from '@/lib/use-pathname'
import { MarkdocContent } from '@/markdoc/render'

function Breadcrumbs({ className }: Readonly<{ className?: string }>) {
  const location = locate(usePathname())
  const crumbs: Array<NavLink> = [{ title: 'Help', href: '/' }]
  if (location && !location.isOverview) {
    crumbs.push({ title: location.section.title, href: location.section.links[0]!.href })
  }

  return (
    <nav
      aria-label="Breadcrumb"
      className={clsx(
        'flex h-9 items-center overflow-hidden max-lg:mask-r-from-[calc(100%-32px)]',
        className,
      )}
    >
      <ol className="flex min-w-0 items-center text-sm whitespace-nowrap">
        {crumbs.map((crumb, index) => (
          <li key={crumb.href} className="flex items-center">
            {index > 0 && (
              <span aria-hidden="true" className="mx-0.5 text-[11px] font-medium text-disabled-foreground">
                /
              </span>
            )}
            <DocLink
              href={crumb.href}
              className={clsx(
                'rounded-sm pr-1.5 text-caption-foreground transition-colors duration-300 hover:text-tertiary-foreground hover:duration-50',
                index > 0 && 'pl-1.5',
              )}
            >
              {crumb.title}
            </DocLink>
          </li>
        ))}
        {location && (
          <li className="flex min-w-0 items-center">
            <span aria-hidden="true" className="mx-0.5 text-[11px] font-medium text-disabled-foreground">
              /
            </span>
            <p aria-current="page" className="truncate pl-1.5 text-primary-foreground">
              {location.isOverview ? location.section.title : location.link.title}
            </p>
          </li>
        )}
      </ol>
    </nav>
  )
}

function PageHeader({ page }: Readonly<{ page: Page }>) {
  const logo = appLogo(usePathname())

  return (
    <header className="mt-10">
      <div className="flex items-center gap-4 max-lg:gap-3">
        {logo && (
          // Decorative: the title beside it names the app.
          <img src={logo} alt="" width={48} height={48} className="size-12 shrink-0 object-contain max-lg:size-9" />
        )}
        <h1 className="min-w-0 font-display text-heading-lg text-balance max-lg:text-heading-md">{page.title}</h1>
      </div>
      {page.description && (
        <p className="mt-6 max-w-[36em] text-lg/6.5 text-balance text-secondary-foreground max-lg:mt-5 max-lg:text-base">
          {page.description}
        </p>
      )}
    </header>
  )
}

type Answer = 'yes' | 'no'
type FeedbackPhase = 'ask' | 'flash' | 'thanks'

/** How long the answer's colour shows before the thanks come in. */
const FLASH_MS = 900

const TONES = {
  yes: {
    fill: 'bg-success-background',
    stroke: 'border-success-stroke',
    text: 'text-success-foreground',
    title: 'Glad it helped!',
    Icon: SmileIcon,
  },
  no: {
    fill: 'bg-danger-background',
    stroke: 'border-danger-stroke',
    text: 'text-danger-foreground',
    title: 'Sorry it didn\u2019t help.',
    Icon: FrownIcon,
  },
} as const

/**
 * "Did this article answer your question?": two buttons. An answer floods the
 * card with its colour (green or red) from the click, then the thanks come in.
 */
function Feedback() {
  const [answer, setAnswer] = useState<Answer>()
  const [phase, setPhase] = useState<FeedbackPhase>('ask')
  const [fill, setFill] = useState<React.CSSProperties>()
  const card = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  function choose(value: Answer, event: React.MouseEvent<HTMLButtonElement>) {
    const box = card.current?.getBoundingClientRect()
    if (!box || answer) return
    // The colour spreads from the click, or from the button's middle when
    // the button was pressed with the keyboard.
    const button = event.currentTarget.getBoundingClientRect()
    const fromKeyboard = event.clientX === 0 && event.clientY === 0
    const x = (fromKeyboard ? button.left + button.width / 2 : event.clientX) - box.left
    const y = (fromKeyboard ? button.top + button.height / 2 : event.clientY) - box.top
    const size = 2 * Math.max(Math.hypot(x, y), Math.hypot(box.width - x, y), Math.hypot(x, box.height - y), Math.hypot(box.width - x, box.height - y))
    setFill({ left: x, top: y, width: size, height: size })
    setAnswer(value)
    setPhase('flash')
    // The buttons go inert: keep focus in the card rather than drop it.
    card.current?.focus({ preventScroll: true })
    timer.current = window.setTimeout(() => setPhase('thanks'), FLASH_MS)
  }

  const tone = answer ? TONES[answer] : undefined
  const asking = phase !== 'thanks'

  function buttonClassName(value: Answer) {
    const chosen = answer === value
    return clsx(
      'relative inline-flex h-10 w-full items-center justify-center gap-x-1.5 rounded-lg px-3.25 text-base transition-[color,background-color,opacity] duration-300',
      !answer &&
        'cursor-pointer bg-secondary-background text-black-400 hover:bg-surface-subtle hover:duration-50 active:bg-surface',
      chosen && clsx('bg-white-100/60', TONES[value].text),
      answer && !chosen && 'bg-secondary-background text-black-400 opacity-40',
    )
  }

  return (
    <div className="mt-15 flex justify-center">
      <div
        ref={card}
        tabIndex={-1}
        className={clsx(
          'relative grid w-fit overflow-hidden rounded-xl border bg-primary-background p-4 outline-none transition-colors',
          phase === 'flash' && tone ? clsx(tone.stroke, 'duration-300') : 'border-subtle-stroke duration-700',
        )}
      >
        <div
          aria-hidden="true"
          data-phase={phase}
          style={fill}
          className={clsx('feedback-fill pointer-events-none absolute -translate-1/2 rounded-full', tone?.fill)}
        />

        <div
          aria-hidden={!asking || undefined}
          inert={answer !== undefined}
          className={clsx(
            'relative col-start-1 row-start-1 flex flex-col items-center gap-3 transition-[opacity,translate,visibility] duration-200 ease-out',
            !asking && 'invisible opacity-0 motion-safe:-translate-y-1.5',
          )}
        >
          <p className="px-2 text-center text-accent-foreground">Did this article answer your question?</p>
          <div className="flex w-full justify-center gap-2">
            {(['yes', 'no'] as const).map((value) => {
              const { Icon } = TONES[value]
              const chosen = answer === value
              return (
                <button key={value} type="button" onClick={(event) => choose(value, event)} className={buttonClassName(value)}>
                  <Icon
                    className={clsx(
                      'transition-colors duration-300',
                      chosen ? 'feedback-pop' : 'text-accent-foreground',
                    )}
                  />
                  {value === 'yes' ? 'Yes' : 'No'}
                </button>
              )
            })}
          </div>
        </div>

        {/* A live region (an output's role is status) from the start, so the
            thanks are announced when they come in. */}
        <output
          aria-live="polite"
          className={clsx(
            'relative col-start-1 row-start-1 flex items-center justify-center gap-3 transition-[opacity,translate] duration-300 ease-out',
            asking ? 'pointer-events-none opacity-0 motion-safe:translate-y-1.5' : 'translate-y-0 opacity-100 delay-100',
          )}
        >
          {!asking && tone && (
            <>
              <span
                className={clsx(
                  'feedback-badge flex size-9 shrink-0 items-center justify-center rounded-full border',
                  tone.fill,
                  tone.stroke,
                  tone.text,
                )}
              >
                <tone.Icon className="size-4.5" />
              </span>
              <span className="flex flex-col">
                <span className="text-primary-foreground">{tone.title}</span>
                <span className="text-sm text-tertiary-foreground">Thanks for letting us know.</span>
              </span>
            </>
          )}
        </output>
      </div>
    </div>
  )
}

/** A card that opens a page: its icon, title and description. */
export function PageCard({
  href,
  title,
  description,
  icon,
}: Readonly<{
  href: string
  title: string
  description?: string
  icon?: React.ReactNode
}>) {
  return (
    <DocLink
      href={href}
      className="group relative flex flex-col gap-4 overflow-hidden rounded-2xl border border-subtle-stroke p-6 pt-5.5 transition-colors duration-400 hover:border-white-800 hover:duration-150"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-secondary-background opacity-0 transition-opacity duration-400 group-hover:opacity-80 group-hover:duration-150"
      />
      <div className="relative flex items-center justify-between">
        {icon ?? <PageIcon className="size-5 text-black-500" />}
        <ArrowRightIcon className="shrink-0 -translate-x-0.25 text-secondary-foreground opacity-0 transition-[opacity,translate] duration-400 ease-in-out group-hover:translate-x-0 group-hover:opacity-100 group-hover:duration-150" />
      </div>
      <div className="relative flex flex-col gap-1">
        <h3 className="font-semibold text-secondary-foreground">{title}</h3>
        {description && (
          <p className="line-clamp-2 text-sm text-balance text-tertiary-foreground">{description}</p>
        )}
      </div>
    </DocLink>
  )
}

/** A section's own page: its pages as cards, then its overview. */
function SectionPage({ page }: Readonly<{ page: Page }>) {
  const location = locate(usePathname())
  const links = location ? sectionPages(location.section) : []

  return (
    <main className="grid grid-cols-18">
      <div className="col-[2/-3] max-lg:col-span-full">
        <Breadcrumbs />
        <PageHeader page={page} />
        {links.length > 0 && (
          <ul className="mt-24 grid grid-cols-3 gap-5 max-xl:grid-cols-2 max-xl:gap-4 max-lg:mt-15 max-md:grid-cols-1">
            {links.map((link) => (
              <li key={link.href} className="flex *:flex-1">
                <PageCard
                  href={link.href}
                  title={link.title}
                  description={pages[link.href]?.description}
                />
              </li>
            ))}
          </ul>
        )}
        <article className="flex max-w-160 flex-col">
          <Line className="my-20 block max-lg:my-15" />
          <h2 className="text-overline text-caption-foreground">About {page.title}</h2>
          <div className="prose mt-6">
            <MarkdocContent content={page.content} />
          </div>
        </article>
        <Line className="my-20 block" />
        <Feedback />
      </div>
    </main>
  )
}

/** A guide: breadcrumb, header, content, and its headings beside it. */
function ArticlePage({ page }: Readonly<{ page: Page }>) {
  return (
    <main className="grid grid-cols-18">
      <Breadcrumbs className="col-[2/-1] max-xl:col-span-full" />
      <article className="col-[2/-6] flex max-w-160 min-w-0 flex-col max-xl:col-span-full">
        <PageHeader page={page} />
        <InlineTableOfContents tableOfContents={page.tableOfContents} />
        <div className="prose mt-15">
          <MarkdocContent content={page.content} />
        </div>
      </article>
      <aside className="col-[-5/-1] max-xl:hidden">
        <TableOfContents tableOfContents={page.tableOfContents} />
      </aside>
      <div className="col-[2/-1] max-xl:col-span-full">
        <Line className="my-20 block" />
        <Feedback />
      </div>
    </main>
  )
}

export function DocsLayout({ page }: Readonly<{ page: Page }>) {
  const location = locate(usePathname())
  return location?.isOverview ? <SectionPage page={page} /> : <ArticlePage page={page} />
}
