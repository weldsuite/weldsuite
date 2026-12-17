import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { Dialog, DialogPanel } from '@headlessui/react'
import clsx from 'clsx'

import { DocLink } from '@/components/DocLink'
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronUpDownIcon,
  CloseIcon,
  ListIcon,
  MenuIcon,
} from '@/components/icons'
import { Logo } from '@/components/Logo'
import { Navigation } from '@/components/Navigation'
import { SearchButton } from '@/components/Search'
import { groups, sectionHref } from '@/lib/navigation'

export const APP_URL = 'https://app.weldsuite.eu'
export const API_REFERENCE_URL = 'https://docs.weldsuite.eu'

/** The groups of apps: every group but the first (Get started) and the last (Workspace). */
const appGroups = groups.slice(1, -1)

const navItemClassName =
  'relative inline-flex h-9 cursor-pointer items-center justify-center gap-x-0.5 rounded-[10px] border px-3 text-[15px] tracking-[-0.01em] text-nowrap transition-colors duration-300 ease-in-out button-ghost hover:duration-50 active:duration-50'

const buttonClassName =
  'relative inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-x-1.5 rounded-[10px] border px-3 text-sm text-nowrap transition-colors duration-300 ease-in-out hover:duration-50 active:duration-50'

/** Closes a dialog when the page changes (a link in it was followed). */
function CloseOnNavigation({ close }: { close: () => void }) {
  const href = useLocation({ select: (location) => location.pathname + location.searchStr })

  useEffect(() => {
    close()
  }, [href, close])

  return null
}

/** The header's Apps menu: every app, by group. */
function AppsMenu() {
  const id = useId()
  const popoverRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-expanded={open}
        className={clsx(navItemClassName, 'pr-2 [anchor-name:--apps-menu]', open && 'bg-surface-subtle')}
      >
        Apps
        <ChevronDownIcon
          className={clsx(
            'text-accent-foreground transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      <div
        ref={popoverRef}
        id={id}
        popover="auto"
        onToggle={(event) => setOpen(event.newState === 'open')}
        className="apps-menu m-0 w-[min(760px,calc(100vw-3rem))] rounded-2xl bg-primary-background p-2 shadow-popover"
      >
        <div className="columns-4 gap-2 p-1">
          {appGroups.map((group) => (
            <div key={group.title} className="break-inside-avoid pb-3">
              <p className="px-2.5 pt-2 pb-1.5 text-overline text-caption-foreground">{group.title}</p>
              <ul>
                {group.sections.map((section) => (
                  <li key={section.title}>
                    <DocLink
                      href={sectionHref(section) ?? section.links[0]!.href}
                      onClick={() => popoverRef.current?.hidePopover()}
                      className="flex rounded-[10px] px-2.5 py-1.5 text-sm text-tertiary-foreground transition-colors hover:bg-surface-subtle hover:text-primary-foreground"
                    >
                      {section.title}
                    </DocLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

/** The phone header's menu: the header's links and buttons. */
function MobileMenu() {
  const [isOpen, setIsOpen] = useState(false)
  const close = useCallback(() => setIsOpen(false), [])

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-label={isOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={isOpen}
        className="relative inline-flex size-9 cursor-pointer items-center justify-center rounded-[10px] border transition-colors duration-300 ease-in-out button-ghost hover:duration-50 active:duration-50 lg:hidden"
      >
        {isOpen ? <CloseIcon className="text-black-500" /> : <MenuIcon className="text-black-500" />}
      </button>
      <CloseOnNavigation close={close} />
      <Dialog open={isOpen} onClose={close} className="lg:hidden" aria-label="Menu">
        <DialogPanel className="fixed inset-x-0 top-(--site-header-height) bottom-0 z-91 flex flex-col overflow-y-auto bg-primary-background">
          <nav aria-label="Main" className="container flex flex-col pt-4">
            {[
              { title: 'Getting started', href: '/getting-started' },
              { title: 'Settings', href: '/settings' },
              { title: 'Self-hosting', href: '/self-hosting/own-identity-provider' },
              { title: 'API reference', href: API_REFERENCE_URL },
            ].map((link) => (
              <DocLink
                key={link.href}
                href={link.href}
                className="flex items-center gap-x-1 border-b border-weak-stroke py-4 text-lg text-secondary-foreground"
              >
                {link.title}
                {link.href.startsWith('http') && <ArrowUpRightIcon className="text-caption-foreground" />}
              </DocLink>
            ))}
            <p className="mt-8 text-overline text-caption-foreground">Apps</p>
            <ul className="mt-2 grid grid-cols-2 gap-x-4">
              {appGroups.flatMap((group) =>
                group.sections.map((section) => (
                  <li key={section.title}>
                    <DocLink
                      href={sectionHref(section) ?? section.links[0]!.href}
                      className="flex py-2 text-sm text-tertiary-foreground"
                    >
                      {section.title}
                    </DocLink>
                  </li>
                )),
              )}
            </ul>
          </nav>
          <div className="container mt-auto flex gap-x-2.5 pt-8 pb-6">
            <a href={APP_URL} className={clsx(buttonClassName, 'h-10 flex-1 button-outline')}>
              Sign in
            </a>
            <DocLink href="/getting-started" className={clsx(buttonClassName, 'h-10 flex-1 button-solid')}>
              Get started
            </DocLink>
          </div>
        </DialogPanel>
      </Dialog>
    </>
  )
}

/** The phone layout's "Contents" button: the side navigation in a sheet. */
function MobileContents() {
  const [isOpen, setIsOpen] = useState(false)
  const close = useCallback(() => setIsOpen(false), [])

  function onLinkClick(event: React.MouseEvent<HTMLAnchorElement>) {
    const link = event.currentTarget
    if (
      link.pathname + link.search + link.hash ===
      window.location.pathname + window.location.search + window.location.hash
    ) {
      close()
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
        className="relative inline-flex h-10 flex-1 cursor-pointer items-center gap-x-2 rounded-xl border pr-2.5 pl-3 text-sm transition-colors duration-300 ease-in-out button-outline hover:duration-50"
      >
        <ListIcon className="shrink-0 text-accent-foreground" />
        <span className="flex-1 text-left">Contents</span>
        <ChevronUpDownIcon className="shrink-0 text-accent-foreground" />
      </button>
      <CloseOnNavigation close={close} />
      <Dialog open={isOpen} onClose={close} className="lg:hidden" aria-label="Contents">
        <DialogPanel className="fixed inset-x-0 top-(--site-header-height) bottom-0 z-91 overflow-y-auto bg-primary-background">
          <div className="container pt-4 pb-10">
            <Navigation onLinkClick={onLinkClick} />
          </div>
        </DialogPanel>
      </Dialog>
    </>
  )
}

export function Header() {
  return (
    <header className="sticky top-0 z-92 border-b border-subtle-stroke bg-primary-background/95">
      <div aria-hidden="true" className="absolute inset-0 -z-1 backdrop-blur-md" />
      <div className="container">
        <div className="flex items-center justify-between pt-2 pb-[7px] lg:pt-4 lg:pb-[15px]">
          <div className="flex items-center gap-x-9">
            <Link to="/" aria-label="WeldSuite Help home" className="-mx-1 -my-2 rounded-xl px-1 py-2">
              <Logo className="h-6 w-auto" />
            </Link>
            <nav aria-label="Main" className="max-lg:hidden">
              <ul className="flex items-center gap-x-1.5">
                <li>
                  <AppsMenu />
                </li>
                <li>
                  <DocLink href="/settings" className={navItemClassName}>
                    Settings
                  </DocLink>
                </li>
                <li>
                  <DocLink href="/self-hosting/own-identity-provider" className={navItemClassName}>
                    Self-hosting
                  </DocLink>
                </li>
                <li>
                  <a href={API_REFERENCE_URL} className={navItemClassName}>
                    API reference
                  </a>
                </li>
              </ul>
            </nav>
          </div>
          <div className="flex items-center gap-x-2.5">
            <a href={APP_URL} className={clsx(buttonClassName, 'button-outline max-lg:hidden')}>
              Sign in
            </a>
            <DocLink
              href="/getting-started"
              className={clsx(buttonClassName, 'button-solid max-lg:hidden')}
            >
              Get started
            </DocLink>
            <MobileMenu />
          </div>
        </div>
      </div>
      <div className="relative flex h-[63px] items-center lg:hidden">
        <div className="container flex items-center gap-x-2">
          <MobileContents />
          <SearchButton variant="icon" className="w-12" />
        </div>
      </div>
    </header>
  )
}
