import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'

import { DocLink } from '@/components/DocLink'
import { ChevronRightIcon, GroupIcon } from '@/components/icons'
import {
  groups,
  locate,
  type NavSection,
  sectionHref,
  sectionPages,
} from '@/lib/navigation'
import { usePathname } from '@/lib/use-pathname'

// useLayoutEffect warns on the server; the marker is placed in the browser only.
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** The section's pages, with a rail and a marker that slides to the current page. */
function SectionPages({
  section,
  open,
  id,
  pathname,
  onLinkClick,
}: Readonly<{
  section: NavSection
  open: boolean
  id: string
  pathname: string
  onLinkClick?: React.MouseEventHandler<HTMLAnchorElement>
}>) {
  const listRef = useRef<HTMLDivElement>(null)
  const [marker, setMarker] = useState<{ top: number } | null>(null)
  const pages = sectionPages(section)
  const hasCurrent = pages.some((link) => link.href === pathname)

  useIsomorphicLayoutEffect(() => {
    const current = listRef.current?.querySelector<HTMLElement>('[aria-current="page"]')
    setMarker(current ? { top: current.offsetTop + current.offsetHeight / 2 } : null)
  }, [pathname, open])

  return (
    <div
      id={id}
      inert={!open}
      className={clsx(
        'grid transition-[grid-template-rows] duration-300 ease-in-out-cubic motion-reduce:transition-none',
        open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div ref={listRef} className="relative mt-0.5 pb-2">
          <div className="flex items-stretch">
            <div className="ml-[15.5px] w-px border-l border-weak-stroke" />
            <ul className="flex-1 pl-[18.5px]">
              {pages.map((link) => (
                <li key={link.href}>
                  <DocLink
                    href={link.href}
                    onClick={onLinkClick}
                    aria-current={link.href === pathname ? 'page' : undefined}
                    className={clsx(
                      '-mx-2 inline-block w-full rounded-[10px] py-1.5 pr-2 pl-1.25 text-sm hover:bg-surface-subtle/80 focus-visible:bg-primary-background focus-visible:text-primary-foreground max-lg:py-2',
                      link.href === pathname ? 'text-primary-foreground' : 'text-black-800',
                    )}
                  >
                    {link.title}
                  </DocLink>
                </li>
              ))}
            </ul>
          </div>
          <div
            aria-hidden="true"
            className={clsx(
              'absolute left-[15px] h-[22px] -translate-y-1/2 rounded-full border-l-2 border-black-500 transition-[top,opacity] duration-500 ease-in-out motion-reduce:transition-none',
              hasCurrent && marker ? 'opacity-100' : 'opacity-0',
            )}
            style={{ top: marker?.top ?? 0 }}
          />
        </div>
      </div>
    </div>
  )
}

function SectionItem({
  section,
  open,
  onToggle,
  pathname,
  onLinkClick,
}: Readonly<{
  section: NavSection
  open: boolean
  onToggle: () => void
  pathname: string
  onLinkClick?: React.MouseEventHandler<HTMLAnchorElement>
}>) {
  const id = useId()
  const href = sectionHref(section)
  const isCurrent = href === pathname
  const labelClassName = clsx(
    'inline-block w-full rounded-[10px] p-1.5 pr-2.5 pl-8 text-left text-sm group-hover:bg-[#F5F6F8] focus-visible:bg-primary-background max-lg:py-2',
    isCurrent ? 'text-primary-foreground' : 'text-accent-foreground',
  )

  return (
    <li>
      <div className="group relative w-full">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={id}
          aria-label={`${section.title} pages`}
          className="group/caret absolute top-0 left-0 z-1 cursor-pointer self-start rounded-[10px] p-1"
        >
          <span className="block rounded-lg p-[5px] transition-[background-color] group-hover/caret:bg-white-500 max-lg:py-[7px]">
            <ChevronRightIcon
              className={clsx(
                'text-accent-foreground transition-transform motion-reduce:transition-none',
                open && 'rotate-90',
              )}
            />
          </span>
        </button>
        {href ? (
          <DocLink
            href={href}
            onClick={onLinkClick}
            aria-current={isCurrent ? 'page' : undefined}
            className={labelClassName}
          >
            {section.title}
          </DocLink>
        ) : (
          <button type="button" onClick={onToggle} className={clsx(labelClassName, 'cursor-pointer')}>
            {section.title}
          </button>
        )}
      </div>
      <SectionPages
        section={section}
        open={open}
        id={id}
        pathname={pathname}
        onLinkClick={onLinkClick}
      />
    </li>
  )
}

export function Navigation({
  className,
  onLinkClick,
}: Readonly<{
  className?: string
  onLinkClick?: React.MouseEventHandler<HTMLAnchorElement>
}>) {
  const pathname = usePathname()
  const currentSection = locate(pathname)?.section.title
  const [openSections, setOpenSections] = useState<Set<string>>(
    () => new Set(currentSection ? [currentSection] : []),
  )

  // Moving to another section opens it; what the reader opened stays open.
  useEffect(() => {
    if (!currentSection) return
    setOpenSections((open) => (open.has(currentSection) ? open : new Set(open).add(currentSection)))
  }, [currentSection])

  function toggle(title: string) {
    setOpenSections((open) => {
      const next = new Set(open)
      if (next.has(title)) next.delete(title)
      else next.add(title)
      return next
    })
  }

  return (
    <nav aria-label="Help topics" className={clsx('flex flex-col gap-4 lg:gap-6', className)}>
      {groups.map((group) => (
        <div key={group.title}>
          <h2 className="flex items-center gap-2.25 rounded-[10px] py-[9px] pl-2.25 max-lg:py-[11px]">
            <GroupIcon icon={group.icon} className="mb-px size-3.5 shrink-0 text-primary-foreground" />
            <span className="text-overline text-primary-foreground">{group.title}</span>
          </h2>
          <ul className="flex flex-col">
            {group.sections.map((section) => (
              <SectionItem
                key={section.title}
                section={section}
                open={openSections.has(section.title)}
                onToggle={() => toggle(section.title)}
                pathname={pathname}
                onLinkClick={onLinkClick}
              />
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}
