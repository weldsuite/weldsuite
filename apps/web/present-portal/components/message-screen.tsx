import type { ReactNode } from 'react'

interface MessageScreenProps {
  title: string
  body?: string | null
  children?: ReactNode
}

/** A centred title and line of text, for the states where there is no deck to show. */
export function MessageScreen({ title, body, children }: Readonly<MessageScreenProps>) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="flex w-full max-w-md flex-col items-center gap-3 text-center">
        <h1 className="text-xl font-semibold">{title}</h1>
        {body ? <p className="text-sm text-muted-foreground">{body}</p> : null}
        {children}
      </div>
    </main>
  )
}
