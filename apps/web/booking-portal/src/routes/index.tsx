import { createFileRoute } from '@tanstack/react-router'
import { usePortal } from '@/components/portal-context'

/** For someone who arrives without a booking page's link: there is nothing to enter here. */
export const Route = createFileRoute('/')({
  component: Home,
})

function Home() {
  const { t, fill, publicOrigin } = usePortal()
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="flex w-full max-w-md flex-col gap-3">
        <h1 className="text-2xl font-semibold text-balance">{t.home.title}</h1>
        <p className="text-sm text-muted-foreground text-pretty">{fill(t.home.description, { example: `${publicOrigin}/acme/intro-call` })}</p>
      </div>
    </main>
  )
}
