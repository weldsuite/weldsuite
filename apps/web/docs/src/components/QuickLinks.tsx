import { PageCard } from '@/components/DocsLayout'
import { GroupIcon } from '@/components/icons'
import { type NavGroupIcon } from '@/lib/navigation'

export function QuickLinks({ children }: Readonly<{ children: React.ReactNode }>) {
  return <ul className="quick-links grid grid-cols-2 gap-4 max-md:grid-cols-1">{children}</ul>
}

// The icons pages name (`icon="installation"`), drawn with the side navigation's.
const ICONS: Record<string, NavGroupIcon> = {
  installation: 'start',
  plugins: 'automation',
  presets: 'work',
  theming: 'workspace',
}

export function QuickLink({
  title,
  description,
  href,
  icon,
}: Readonly<{
  title: string
  description: string
  href: string
  icon?: string
}>) {
  return (
    <li className="flex *:flex-1">
      <PageCard
        href={href}
        title={title}
        description={description}
        icon={<GroupIcon icon={ICONS[icon ?? ''] ?? 'start'} className="size-5 text-black-500" strokeWidth={1} />}
      />
    </li>
  )
}
