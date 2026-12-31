import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { Dialog, DialogPanel } from '@headlessui/react'
import clsx from 'clsx'

import {
  ChevronUpDownIcon,
  CloseIcon,
  ListIcon,
  MenuIcon,
  PhoneIcon,
  WebsiteChevronDownIcon,
  WebsiteChevronRightIcon,
} from '@/components/icons'
import { Logo } from '@/components/Logo'
import { Navigation } from '@/components/Navigation'
import { SearchButton } from '@/components/Search'
import {
  APP_URL,
  enterprise,
  pricing,
  type Product,
  productLinks,
  products,
  REPOSITORY_URL,
  resources,
  type WebsiteLink,
} from '@/lib/website'

// The website's header (www.weldsuite.eu, components/Header.tsx in its
// repository), so the two sites read as one: same links, sizes and colours.
// The colours are the website's own, not this site's theme. On phones the
// help site adds a bar of its own under it, with its contents and search.

type MenuName = 'products' | 'resources'

const navItemClassName =
  'inline-flex h-9 w-max cursor-pointer items-center justify-center rounded-[11px] px-4 py-2 text-[15px]/[22.5px] font-medium transition-colors hover:bg-[#f6f7f9] hover:text-[#111827]'

const menuItemClassName =
  'group flex rounded-xl border border-transparent p-2 transition-colors duration-50 ease-in-out hover:bg-[#f3f4f6] active:bg-[#edeff3]'

const buttonClassName =
  'inline-flex h-10 items-center justify-center rounded-[11px] text-[14px]/5 font-semibold whitespace-nowrap transition-colors'

const outlineButtonClassName = 'border border-[#e5e5e5] bg-white text-[#0a0a0a] hover:bg-[#f5f5f5] hover:text-[#171717]'

/** Closes a dialog when the page changes (a link in it was followed). */
function CloseOnNavigation({ close }: { close: () => void }) {
  const href = useLocation({ select: (location) => location.pathname + location.searchStr })

  useEffect(() => {
    close()
  }, [href, close])

  return null
}

/**
 * Closes an open menu on Escape (focus goes back to its button) and on a
 * press outside `ref`.
 */
function useDismiss(ref: React.RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (ref.current?.contains(document.activeElement)) {
        ref.current.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus()
      }
      close()
    }
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) close()
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [ref, open, close])
}

/** An app's logo in its grey box, which takes the app's colour on hover. */
function ProductLogo({ product, small }: Readonly<{ product: Product; small?: boolean }>) {
  const size = small ? 'size-4' : 'size-4.5'
  return (
    <span
      className={clsx(
        'flex shrink-0 items-center justify-center rounded-lg bg-[#f3f4f6] transition-colors group-hover:bg-(--tint)',
        small ? 'size-7' : 'size-8',
      )}
      style={{ '--tint': `${product.color}18` } as React.CSSProperties}
    >
      {product.app === 'weldcall' ? (
        <PhoneIcon className={clsx(size, 'text-[#4ade80]')} />
      ) : (
        <img
          src={`/images/apps/${product.app}.svg`}
          alt=""
          width={18}
          height={18}
          loading="lazy"
          decoding="async"
          className={clsx(size, 'object-contain')}
        />
      )}
    </span>
  )
}

/** The chevron that slides in on the right of a menu item on hover. */
function MenuArrow() {
  return (
    <WebsiteChevronRightIcon className="size-3 -translate-x-px text-[#232529] opacity-0 transition-[opacity,translate] duration-50 ease-in-out group-hover:translate-x-0 group-hover:opacity-100 group-hover:duration-300 motion-reduce:transition-none" />
  )
}

function MenuLink({ link }: Readonly<{ link: WebsiteLink }>) {
  return (
    <a
      href={link.href}
      className={clsx(
        menuItemClassName,
        'items-center justify-between gap-1.5 text-[15px]/[22.5px] font-medium text-[#2e3238] hover:text-[#232529]',
      )}
    >
      {link.title}
      <MenuArrow />
    </a>
  )
}

function ProductsPanel() {
  return (
    <div className="flex">
      <div className="min-w-0 flex-1 py-8 pr-8">
        {/* 8px out, so the logos line up with the page. */}
        <ul className="-mx-2 grid grid-cols-3 gap-x-4 gap-y-0.5">
          {products.map((product) => (
            <li key={product.href}>
              <a href={product.href} className={clsx(menuItemClassName, 'items-center gap-3')}>
                <ProductLogo product={product} />
                <span className="min-w-0 flex-1 text-[14px]/5 font-medium">
                  <span className="block truncate text-[#1c1d1f]">{product.title}</span>
                  <span className="block truncate text-[#6f7988]">{product.description}</span>
                </span>
                <MenuArrow />
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div className="relative w-70 shrink-0 self-stretch py-8 pr-6 pl-8">
        {/* The grey runs on to the window's edge. */}
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 -right-[100vw] border-l border-[#f3f4f6] bg-[#f9fafb]"
        />
        <ul className="relative -mx-2 flex flex-col gap-0.5">
          {productLinks.map((link) => (
            <li key={link.href}>
              <MenuLink link={link} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function ResourcesPanel() {
  return (
    <div className="py-8">
      <ul className="-mx-2 grid grid-cols-3 gap-x-4 gap-y-0.5">
        {resources.map((link) => (
          <li key={link.href}>
            <MenuLink link={link} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * A menu of the header: its button, and the panel that folds open under the
 * header over the page's full width. `replaced` while the other menu is open:
 * moving from one to the other swaps the panels at once, without folding.
 */
function MenuItem({
  title,
  open,
  replaced,
  onEnter,
  onLeave,
  onToggle,
  onClose,
  children,
}: Readonly<{
  title: string
  open: boolean
  replaced: boolean
  onEnter: () => void
  onLeave: () => void
  onToggle: () => void
  onClose: () => void
  children: React.ReactNode
}>) {
  const id = useId()
  const hovering = useRef(false)
  // The panel's content renders from the first time it opens, and stays while it folds away.
  const [opened, setOpened] = useState(false)
  if (open && !opened) setOpened(true)

  return (
    <li
      onPointerEnter={(event) => {
        if (event.pointerType === 'touch') return
        hovering.current = true
        onEnter()
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'touch') return
        hovering.current = false
        onLeave()
      }}
      onBlur={(event) => {
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onClose()
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        // A mouse has opened it by pointing at it: its click must not close it again.
        onClick={(event) => (event.detail > 0 && hovering.current ? onEnter() : onToggle())}
        className={clsx(navItemClassName, open ? 'bg-[#f6f7f9] text-[#111827]' : 'text-[#4b5563]')}
      >
        {title}
        <WebsiteChevronDownIcon
          className={clsx(
            'relative top-px ml-1 size-3 transition duration-300 motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      <div
        id={id}
        inert={!open}
        className={clsx(
          'absolute inset-x-0 top-[calc(var(--site-nav-height)-1px)] grid max-h-[calc(100dvh-var(--site-nav-height)+1px)] border-b border-[#e4e7ec] bg-white transition-[grid-template-rows] duration-300 ease-in-out motion-reduce:transition-none',
          open ? 'grid-rows-[1fr] shadow-[0_6px_16px_-4px_rgba(0,0,0,0.06)]' : 'grid-rows-[0fr]',
          replaced && 'hidden',
        )}
      >
        {/* Only a window too low for the panel scrolls it. */}
        <div className="min-h-0 overflow-hidden [@media(height<43rem)]:overflow-y-auto">
          <div
            className={clsx(
              'border-t border-[#f3f4f6] transition-opacity duration-200 ease-in-out motion-reduce:transition-none',
              open ? 'opacity-100' : 'opacity-0',
            )}
          >
            <div className="container">{opened && children}</div>
          </div>
        </div>
      </div>
    </li>
  )
}

/** The links in the middle of the header, on wide screens. */
function MainNavigation() {
  const [openMenu, setOpenMenu] = useState<MenuName | null>(null)
  const closeTimer = useRef<number | undefined>(undefined)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => () => window.clearTimeout(closeTimer.current), [])

  const show = useCallback((menu: MenuName | null) => {
    window.clearTimeout(closeTimer.current)
    setOpenMenu(menu)
  }, [])
  const close = useCallback(() => show(null), [show])
  useDismiss(listRef, openMenu !== null, close)

  function menuProps(menu: MenuName) {
    return {
      open: openMenu === menu,
      replaced: openMenu !== null && openMenu !== menu,
      onEnter: () => show(menu),
      // Long enough for the pointer to cross from the button to the panel.
      onLeave: () => {
        window.clearTimeout(closeTimer.current)
        closeTimer.current = window.setTimeout(close, 150)
      },
      onToggle: () => show(openMenu === menu ? null : menu),
      onClose: close,
    }
  }

  return (
    <nav aria-label="Main" className="max-lg:hidden">
      <ul ref={listRef} className="flex items-center gap-1">
        <MenuItem title="Products" {...menuProps('products')}>
          <ProductsPanel />
        </MenuItem>
        {[pricing, enterprise].map((link) => (
          <li key={link.href}>
            <a href={link.href} className={clsx(navItemClassName, 'text-[#4b5563]')}>
              {link.title}
            </a>
          </li>
        ))}
        <MenuItem title="Resources" {...menuProps('resources')}>
          <ResourcesPanel />
        </MenuItem>
      </ul>
    </nav>
  )
}

/** Products and Resources in the phone menu: a button that lists its links under it. */
function MobileSection({
  title,
  open,
  onToggle,
  children,
}: Readonly<{ title: string; open: boolean; onToggle: () => void; children: React.ReactNode }>) {
  const id = useId()
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
        className="flex w-full cursor-pointer items-center justify-between px-2 py-1 font-medium"
      >
        {title}
        <WebsiteChevronDownIcon
          className={clsx(
            'size-4 transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      <ul id={id} hidden={!open} className="mt-2">
        {open && children}
      </ul>
    </li>
  )
}

/** The phone header's menu: the header's links and buttons. */
function MobileMenu() {
  const id = useId()
  const [isOpen, setIsOpen] = useState(false)
  const [openSection, setOpenSection] = useState<MenuName | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setIsOpen(false), [])
  useDismiss(ref, isOpen, close)

  function toggleSection(section: MenuName) {
    setOpenSection((open) => (open === section ? null : section))
  }

  const linkClassName = 'flex rounded-lg p-2 text-[14px]/5 transition-colors hover:bg-[#f9fafb]'

  return (
    <div
      ref={ref}
      className="flex lg:hidden"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close()
      }}
    >
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-label={isOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={isOpen}
        aria-controls={id}
        className="cursor-pointer text-[#374151]"
      >
        {isOpen ? <CloseIcon /> : <MenuIcon />}
      </button>
      <div
        id={id}
        hidden={!isOpen}
        className="absolute inset-x-0 top-[calc(var(--site-nav-height)-1px)] z-1 max-h-[calc(100dvh-var(--site-nav-height)+1px)] overflow-y-auto overscroll-contain border-b border-[#e4e7ec] bg-white pb-4"
      >
        <nav aria-label="Menu" className="container text-[#111827]">
          <div className="border-t border-[#f3f4f6] py-4">
            <ul className="space-y-4">
              <MobileSection
                title="Products"
                open={openSection === 'products'}
                onToggle={() => toggleSection('products')}
              >
                {products.map((product) => (
                  <li key={product.href} className="not-first:mt-0.5">
                    <a href={product.href} className={clsx(linkClassName, 'group items-center gap-2.5')}>
                      <ProductLogo product={product} small />
                      <span>
                        <span className="block text-[13px]/[16.25px] font-medium">{product.title}</span>
                        <span className="block text-[11px]/[13.75px] text-[#6b7280]">{product.description}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </MobileSection>
              {[pricing, enterprise].map((link) => (
                <li key={link.href}>
                  <a href={link.href} className="block px-2 py-1 font-medium">
                    {link.title}
                  </a>
                </li>
              ))}
              <MobileSection
                title="Resources"
                open={openSection === 'resources'}
                onToggle={() => toggleSection('resources')}
              >
                {resources.map((link) => (
                  <li key={link.href} className="not-first:mt-1">
                    <a href={link.href} className={linkClassName}>
                      {link.title}
                    </a>
                  </li>
                ))}
              </MobileSection>
            </ul>
            <div className="mt-4 space-y-2 border-t border-[#f3f4f6] pt-4 text-[14px]/5 font-medium">
              <a
                href={REPOSITORY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 rounded-xl border border-[#d1d5db] px-4 py-2 text-[#374151]"
              >
                <img src="/images/github.svg" alt="" width={18} height={18} className="size-4.5 shrink-0" />
                <span>GitHub</span>
              </a>
              <a
                href={`${APP_URL}/auth/login`}
                className="block rounded-xl border border-[#d1d5db] px-4 py-2 text-center text-[#374151]"
              >
                Sign in
              </a>
              <a
                href={`${APP_URL}/auth/register`}
                className="flex h-[38px] items-center justify-center rounded-[11px] bg-black px-4 text-white"
              >
                Start free trial
              </a>
            </div>
          </div>
        </nav>
      </div>
    </div>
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
    <header className="sticky top-0 z-92 bg-white">
      {/* The website's text: Inter without this site's tracking and smoothing. */}
      <div className="border-b border-[#e4e7ec] text-[16px]/6 font-normal tracking-normal subpixel-antialiased">
        <div className="container flex items-center justify-between py-4 lg:grid lg:grid-cols-[1fr_auto_1fr]">
          <Link to="/" aria-label="WeldSuite Help home" className="justify-self-start text-[#0f1726]">
            <Logo className="h-6 w-auto sm:h-7" />
          </Link>
          <MainNavigation />
          <div className="flex items-center gap-3 justify-self-end max-lg:hidden">
            {/* From 1120px, as on the website: below that it would touch the links. */}
            <a
              href={REPOSITORY_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub"
              className={clsx(buttonClassName, outlineButtonClassName, 'w-10 max-[1120px]:hidden')}
            >
              <img src="/images/github.svg" alt="" width={20} height={20} className="size-5 shrink-0" />
            </a>
            <a href={`${APP_URL}/auth/login`} className={clsx(buttonClassName, outlineButtonClassName, 'px-4')}>
              Sign in
            </a>
            <a
              href={`${APP_URL}/auth/register`}
              className={clsx(buttonClassName, 'bg-black px-4 text-[#fafafa] hover:bg-black/90')}
            >
              Start free trial
            </a>
          </div>
          <MobileMenu />
        </div>
      </div>
      <div className="flex h-[63px] items-center border-b border-subtle-stroke lg:hidden">
        <div className="container flex items-center gap-x-2">
          <MobileContents />
          <SearchButton variant="icon" className="w-12" />
        </div>
      </div>
    </header>
  )
}
