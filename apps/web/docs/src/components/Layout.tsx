import { useEffect, useRef } from 'react'
import { Link } from '@tanstack/react-router'

import { DocLink } from '@/components/DocLink'
import { Header } from '@/components/Header'
import { Line } from '@/components/Line'
import { Logo } from '@/components/Logo'
import { Navigation } from '@/components/Navigation'
import { SearchButton, SearchProvider } from '@/components/Search'
import { groups, sectionHref } from '@/lib/navigation'
import { API_REFERENCE_URL, APP_URL } from '@/lib/website'

/** The side navigation: the search button, then the groups, scrolled to the current page. */
function Sidebar() {
  const scrollRef = useRef<HTMLDivElement>(null)

  // Opening a page deep in the list shows its link, without scrolling the page.
  useEffect(() => {
    const scroller = scrollRef.current
    const current = scroller?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!scroller || !current) return
    const top = current.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    if (top > scroller.clientHeight - 80) {
      scroller.scrollTop = top - scroller.clientHeight / 3
    }
  }, [])

  return (
    <div className="col-[1/6] border-r border-subtle-stroke max-xl:col-[1/7] max-lg:hidden">
      <div className="sticky top-(--site-header-height) flex h-[calc(100dvh-var(--site-header-height))] flex-col pt-10">
        <div className="pr-6">
          <SearchButton variant="sidebar" />
        </div>
        <div
          ref={scrollRef}
          className="relative flex-1 overflow-y-scroll pt-[39px] pr-6 pb-8 [scrollbar-gutter:stable] [scrollbar-width:thin] mask-t-from-[calc(100%-39px)]"
        >
          <Navigation />
        </div>
      </div>
    </div>
  )
}

function Footer() {
  const year = new Date().getFullYear()
  const footerGroups = [
    ...groups.slice(1),
    {
      title: 'Help',
      sections: [
        { title: 'Home', href: '/' },
        { title: 'Getting started', href: '/getting-started' },
        { title: 'API reference', href: API_REFERENCE_URL },
        { title: 'Open WeldSuite', href: APP_URL },
      ],
    },
  ]

  return (
    <footer className="relative flex min-h-[40svh] w-full flex-col justify-between bg-primary-background">
      <Line className="block" />
      <div className="container flex-1">
        <div className="grid grid-cols-12 gap-y-12 px-px pt-20 pb-12">
          <div className="col-[1/2] max-lg:col-[1/4] max-md:col-[1/6]">
            <Link to="/" aria-label="WeldSuite Help home" className="-m-1 flex rounded-lg p-1">
              <Logo className="h-auto w-full" />
            </Link>
          </div>
          <div className="col-[5/-1] columns-4 gap-0 max-xl:col-[4/-1] max-xl:columns-3 max-lg:col-[1/-1] max-lg:columns-2">
            {footerGroups.map((group) => (
              <div key={group.title} className="break-inside-avoid pb-7">
                <h2 className="py-1 text-sm text-caption-foreground">{group.title}</h2>
                <ul>
                  {group.sections.map((section) => {
                    const href = 'href' in section ? section.href : (sectionHref(section) ?? section.links[0]!.href)
                    return (
                      <li key={section.title}>
                        <DocLink
                          href={href}
                          className="-mx-1 flex w-fit items-center rounded-lg p-1 text-sm font-normal text-tertiary-foreground transition-[color] duration-150 ease-out hover:text-secondary-foreground"
                        >
                          {section.title}
                        </DocLink>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="bg-secondary-background">
        <div className="container">
          <div className="flex flex-wrap items-center justify-between gap-6 px-px py-10">
            <p className="text-xs font-normal text-caption-foreground">© {year} WeldSuite</p>
            <ul className="flex gap-4 text-xs font-normal text-caption-foreground">
              <li>
                <a href="https://weldsuite.eu" className="transition-colors hover:text-accent-foreground">
                  weldsuite.eu
                </a>
              </li>
              <li>
                <a href={API_REFERENCE_URL} className="transition-colors hover:text-accent-foreground">
                  API reference
                </a>
              </li>
              <li>
                <a href={APP_URL} className="transition-colors hover:text-accent-foreground">
                  Open WeldSuite
                </a>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </footer>
  )
}

export function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <SearchProvider>
      <div className="flex min-h-full w-full flex-col">
        <Header />
        <div className="container grid flex-1 grid-cols-24">
          <Sidebar />
          <div className="col-[7/-1] min-w-0 pt-10 pb-20 max-xl:col-[8/-1] max-lg:col-span-full">
            {children}
          </div>
        </div>
        <Footer />
      </div>
    </SearchProvider>
  )
}
