import {
  motion,
  useMotionTemplate,
  useMotionValue,
  type MotionValue,
} from 'framer-motion'

import { DocLink } from '@/components/DocLink'
import { GridPattern } from '@/components/GridPattern'
import { Heading } from '@/components/Heading'
import { UsersIcon } from '@/components/icons/UsersIcon'
import { ClipboardIcon } from '@/components/icons/ClipboardIcon'
import { ChatBubbleIcon } from '@/components/icons/ChatBubbleIcon'
import { CalendarIcon } from '@/components/icons/CalendarIcon'
import { BookIcon } from '@/components/icons/BookIcon'
import { FolderIcon } from '@/components/icons/FolderIcon'
import { PaperAirplaneIcon } from '@/components/icons/PaperAirplaneIcon'

interface Resource {
  href: string
  name: string
  description: string
  icon: React.ComponentType<{ className?: string }>
  pattern: Omit<
    React.ComponentPropsWithoutRef<typeof GridPattern>,
    'width' | 'height' | 'x'
  >
}

const resources: Array<Resource> = [
  {
    href: '/companies',
    name: 'Companies',
    description:
      'Manage CRM company records — retrieve, create, update, and delete companies in your workspace.',
    icon: UsersIcon,
    pattern: {
      y: 16,
      squares: [
        [0, 1],
        [1, 3],
      ],
    },
  },
  {
    href: '/projects',
    name: 'Projects',
    description:
      'Access WeldFlow project data, including tasks, members, sprints, milestones, and more.',
    icon: ClipboardIcon,
    pattern: {
      y: -6,
      squares: [
        [-1, 2],
        [1, 3],
      ],
    },
  },
  {
    href: '/channels',
    name: 'Channels',
    description:
      'Read and manage WeldChat channels, members, messages, drafts, bookmarks, and sections.',
    icon: ChatBubbleIcon,
    pattern: {
      y: 32,
      squares: [
        [0, 2],
        [1, 4],
      ],
    },
  },
  {
    href: '/calendars',
    name: 'Calendars',
    description:
      'Create and query WeldCalendar calendars and events, including recurring event support.',
    icon: CalendarIcon,
    pattern: {
      y: 22,
      squares: [[0, 1]],
    },
  },
  {
    href: '/weldbooks',
    name: 'WeldBooks',
    description:
      'Manage accounting entities, invoices, bills, bank accounts, journal entries, tax rates, and the full WeldBooks ledger via the API.',
    icon: BookIcon,
    pattern: {
      y: 18,
      squares: [
        [0, 2],
        [1, 3],
      ],
    },
  },
  {
    href: '/weldreach',
    name: 'WeldReach',
    description:
      'Run cold email outreach: import prospects, build and launch campaigns, read the reply inbox and answer prospects.',
    icon: PaperAirplaneIcon,
    pattern: {
      y: 26,
      squares: [
        [0, 1],
        [1, 2],
      ],
    },
  },
  {
    href: '/weldbound',
    name: 'WeldBound',
    description:
      'Email marketing to people who opted in: list topics, subscribe and unsubscribe addresses, and read campaigns and their reports.',
    icon: PaperAirplaneIcon,
    pattern: {
      y: 14,
      squares: [
        [0, 2],
        [1, 3],
      ],
    },
  },
  {
    href: '/files',
    name: 'Files',
    description:
      'Manage WeldDrive file metadata — list, update, soft-delete, and organise files into folders.',
    icon: FolderIcon,
    pattern: {
      y: 10,
      squares: [
        [1, 2],
        [2, 4],
      ],
    },
  },
]

function ResourceIcon({ icon: Icon }: Readonly<{ icon: Resource['icon'] }>) {
  return (
    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-900/5 ring-1 ring-zinc-900/25 backdrop-blur-[2px] transition duration-300 group-hover:bg-white/50 group-hover:ring-zinc-900/25 dark:bg-white/7.5 dark:ring-white/15 dark:group-hover:bg-emerald-300/10 dark:group-hover:ring-emerald-400">
      <Icon className="h-5 w-5 fill-zinc-700/10 stroke-zinc-700 transition-colors duration-300 group-hover:stroke-zinc-900 dark:fill-white/10 dark:stroke-zinc-400 dark:group-hover:fill-emerald-300/10 dark:group-hover:stroke-emerald-400" />
    </div>
  )
}

function ResourcePattern({
  mouseX,
  mouseY,
  ...gridProps
}: Resource['pattern'] & {
  mouseX: MotionValue<number>
  mouseY: MotionValue<number>
}) {
  const maskImage = useMotionTemplate`radial-gradient(180px at ${mouseX}px ${mouseY}px, white, transparent)`
  const style = { maskImage, WebkitMaskImage: maskImage }

  return (
    <div className="pointer-events-none">
      <div className="absolute inset-0 rounded-2xl mask-[linear-gradient(white,transparent)] transition duration-300 group-hover:opacity-50">
        <GridPattern
          width={72}
          height={56}
          x="50%"
          className="absolute inset-x-0 inset-y-[-30%] h-[160%] w-full skew-y-[-18deg] fill-black/2 stroke-black/5 dark:fill-white/1 dark:stroke-white/2.5"
          {...gridProps}
        />
      </div>
      <motion.div
        className="absolute inset-0 rounded-2xl bg-linear-to-r from-[#D7EDEA] to-[#F4FBDF] opacity-0 transition duration-300 group-hover:opacity-100 dark:from-[#202D2E] dark:to-[#303428]"
        style={style}
      />
      <motion.div
        className="absolute inset-0 rounded-2xl opacity-0 mix-blend-overlay transition duration-300 group-hover:opacity-100"
        style={style}
      >
        <GridPattern
          width={72}
          height={56}
          x="50%"
          className="absolute inset-x-0 inset-y-[-30%] h-[160%] w-full skew-y-[-18deg] fill-black/50 stroke-black/70 dark:fill-white/2.5 dark:stroke-white/10"
          {...gridProps}
        />
      </motion.div>
    </div>
  )
}

function Resource({ resource }: Readonly<{ resource: Resource }>) {
  const mouseX = useMotionValue(0)
  const mouseY = useMotionValue(0)

  function onMouseMove({
    currentTarget,
    clientX,
    clientY,
  }: React.MouseEvent<HTMLDivElement>) {
    const { left, top } = currentTarget.getBoundingClientRect()
    mouseX.set(clientX - left)
    mouseY.set(clientY - top)
  }

  return (
    <div
      key={resource.href}
      onMouseMove={onMouseMove}
      className="group relative flex rounded-2xl bg-zinc-50 transition-shadow hover:shadow-md hover:shadow-zinc-900/5 dark:bg-white/2.5 dark:hover:shadow-black/5"
    >
      <ResourcePattern {...resource.pattern} mouseX={mouseX} mouseY={mouseY} />
      <div className="absolute inset-0 rounded-2xl ring-1 ring-zinc-900/7.5 ring-inset group-hover:ring-zinc-900/10 dark:ring-white/10 dark:group-hover:ring-white/20" />
      <div className="relative rounded-2xl px-4 pt-16 pb-4">
        <ResourceIcon icon={resource.icon} />
        <h3 className="mt-4 text-sm/7 font-semibold text-zinc-900 dark:text-white">
          <DocLink href={resource.href}>
            <span className="absolute inset-0 rounded-2xl" />
            {resource.name}
          </DocLink>
        </h3>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          {resource.description}
        </p>
      </div>
    </div>
  )
}

export function Resources() {
  return (
    <div className="my-16 xl:max-w-none">
      <Heading level={2} id="resources">
        Resources
      </Heading>
      <div className="not-prose mt-4 grid grid-cols-1 gap-8 border-t border-zinc-900/5 pt-10 sm:grid-cols-2 xl:grid-cols-4 dark:border-white/5">
        {resources.map((resource) => (
          <Resource key={resource.href} resource={resource} />
        ))}
      </div>
    </div>
  )
}
