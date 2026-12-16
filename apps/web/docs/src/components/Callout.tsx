import clsx from 'clsx'

import { InfoIcon, WarningIcon } from '@/components/icons'

export function Callout({
  title,
  children,
  type = 'note',
}: Readonly<{
  title?: string
  children: React.ReactNode
  type?: 'note' | 'warning'
}>) {
  const Icon = type === 'warning' ? WarningIcon : InfoIcon

  return (
    <div
      className={clsx(
        'callout grid grid-cols-[max-content_1fr] items-start gap-x-2.5 gap-y-2 rounded-2xl border border-weak-stroke bg-secondary-background p-5 text-sm font-normal text-secondary-foreground',
        type === 'warning' && 'callout-warning',
      )}
    >
      <div
        className={clsx(
          'flex h-5 shrink-0 items-center',
          type === 'warning' ? 'text-warning-foreground' : 'text-tertiary-foreground',
        )}
      >
        <Icon />
      </div>
      <div className="callout-body min-w-0 text-sm *:leading-5">
        {title ? <p className="font-semibold text-primary-foreground">{title}</p> : null}
        {children}
      </div>
    </div>
  )
}
