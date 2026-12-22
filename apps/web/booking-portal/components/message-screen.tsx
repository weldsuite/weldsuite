import type { ReactNode } from 'react'

interface MessageScreenProps {
  title: string
  body?: string | null
  /** An icon over the title. */
  icon?: ReactNode
  children?: ReactNode
}

/** A centred title and line of text, for the states where there is no booking page to show. */
export function MessageScreen({ title, body, icon, children }: Readonly<MessageScreenProps>) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="flex w-full max-w-md flex-col items-center gap-3 text-center">
        {icon}
        <h1 className="text-xl font-semibold text-balance">{title}</h1>
        {body ? <p className="text-sm text-muted-foreground text-pretty">{body}</p> : null}
        {children ? <div className="mt-3 flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center">{children}</div> : null}
      </div>
    </main>
  )
}
