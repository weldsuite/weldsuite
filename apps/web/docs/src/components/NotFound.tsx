import { DocLink } from '@/components/DocLink'

export function NotFound() {
  return (
    <main className="grid grid-cols-18">
      <div className="col-[2/-3] flex flex-col items-center py-24 text-center max-lg:col-span-full">
        <p className="text-overline text-caption-foreground">404</p>
        <h1 className="mt-3 font-display text-heading-md text-balance">Page not found</h1>
        <p className="mt-4 text-lg text-accent-foreground">
          Sorry, we couldn’t find the page you’re looking for.
        </p>
        <DocLink
          href="/"
          className="relative mt-8 inline-flex h-9 items-center justify-center rounded-[10px] border px-3 text-sm transition-colors duration-300 button-outline hover:duration-50"
        >
          Go back home
        </DocLink>
      </div>
    </main>
  )
}
