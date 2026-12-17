import { createFileRoute } from '@tanstack/react-router'
import { HomeForm } from '@/components/home-form'
import { usePortal } from '@/components/portal-context'

/** For someone who arrives without a meeting's link: paste it here. */
export const Route = createFileRoute('/')({
  component: Home,
})

function Home() {
  const { t } = usePortal()
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="flex w-full max-w-md flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold text-balance">{t.home.title}</h1>
          <p className="text-sm text-muted-foreground text-pretty">{t.home.description}</p>
        </div>
        <HomeForm />
      </div>
    </main>
  )
}
