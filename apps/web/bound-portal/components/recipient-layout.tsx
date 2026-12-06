import type { ReactNode } from 'react'
import { brandColor, logoSrc } from '@/lib/brand'
import type { PageWorkspace } from '@/lib/contract'

/**
 * The workspace's brand above a page: its colour as a bar (an SVG fill, which
 * needs no inline style under the page's CSP), its logo and its name. The logo
 * is decorative: the name next to it is the text.
 */
export function BrandHeader({ workspace }: { workspace: PageWorkspace }) {
  const color = brandColor(workspace.color)
  const logo = logoSrc(workspace.logoUrl)
  return (
    <header className="grid justify-items-center gap-3 text-center">
      {color ? (
        <svg aria-hidden="true" focusable="false" className="h-1.5 w-16" viewBox="0 0 64 6" preserveAspectRatio="none">
          <rect width="64" height="6" rx="3" fill={color} />
        </svg>
      ) : null}
      {logo ? <img src={logo} alt="" className="h-12 w-auto max-w-48 object-contain" referrerPolicy="no-referrer" decoding="async" /> : null}
      <p className="text-sm font-medium text-muted-foreground">{workspace.name}</p>
    </header>
  )
}

/** A recipient page: the workspace's brand, then the page's card. */
export function RecipientLayout({ workspace, children }: { workspace: PageWorkspace; children: ReactNode }) {
  return (
    <main className="mx-auto grid min-h-svh w-full max-w-lg content-start gap-8 px-4 py-10 sm:py-16">
      <BrandHeader workspace={workspace} />
      <div className="grid gap-6 rounded-xl border bg-card p-6 text-card-foreground shadow-sm">{children}</div>
    </main>
  )
}
