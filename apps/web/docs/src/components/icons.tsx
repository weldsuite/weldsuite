// The help site's line icons. Decorative: each is hidden from assistive
// technology, the control around it carries the name.

import clsx from 'clsx'

import { type NavGroupIcon } from '@/lib/navigation'

type IconProps = Readonly<React.ComponentPropsWithoutRef<'svg'>>

function Svg({ size, children, className, ...props }: IconProps & { size: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={clsx('shrink-0', className)}
      {...props}
    >
      {children}
    </svg>
  )
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <Svg size={14} strokeWidth={1.1} {...props}>
      <path d="m5.5 3.5 3.5 3.5-3.5 3.5" />
    </Svg>
  )
}

/** The website header's icons (Lucide's). */
export function WebsiteChevronDownIcon(props: IconProps) {
  return (
    <Svg size={24} strokeWidth={2} {...props}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  )
}

export function WebsiteChevronRightIcon(props: IconProps) {
  return (
    <Svg size={24} strokeWidth={2.5} {...props}>
      <path d="m9 18 6-6-6-6" />
    </Svg>
  )
}

export function PhoneIcon(props: IconProps) {
  return (
    <Svg size={24} strokeWidth={2} fill="currentColor" {...props}>
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
    </Svg>
  )
}

export function ChevronUpDownIcon(props: IconProps) {
  return (
    <Svg size={14} strokeWidth={1.1} {...props}>
      <path d="m4.5 5.5 2.5-2.5 2.5 2.5M4.5 8.5 7 11l2.5-2.5" />
    </Svg>
  )
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <Svg size={14} strokeWidth={1.2} {...props}>
      <path d="M2.75 7h8.5M7.75 3.5 11.25 7l-3.5 3.5" />
    </Svg>
  )
}

export function SearchIcon(props: IconProps) {
  return (
    <Svg size={18} strokeWidth={1.2} {...props}>
      <circle cx="7.9" cy="7.9" r="5.9" />
      <path d="m12.2 12.2 3.6 3.6" />
    </Svg>
  )
}

export function MenuIcon(props: IconProps) {
  return (
    <Svg size={24} strokeWidth={2} {...props}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </Svg>
  )
}

export function CloseIcon(props: IconProps) {
  return (
    <Svg size={24} strokeWidth={2} {...props}>
      <path d="M18 6 6 18M6 6l12 12" />
    </Svg>
  )
}

export function ListIcon(props: IconProps) {
  return (
    <Svg size={16} strokeWidth={1.2} {...props}>
      <path d="M6 4h7.5M6 8h7.5M6 12h7.5" />
      <path d="M2.75 4h.01M2.75 8h.01M2.75 12h.01" strokeWidth={1.6} />
    </Svg>
  )
}

export function LinkIcon(props: IconProps) {
  return (
    <Svg size={14} strokeWidth={1.2} {...props}>
      <path d="M6.1 7.9a2.5 2.5 0 0 0 3.6.2l1.8-1.8a2.5 2.5 0 0 0-3.5-3.5l-.7.7" />
      <path d="M7.9 6.1a2.5 2.5 0 0 0-3.6-.2L2.5 7.7a2.5 2.5 0 0 0 3.5 3.5l.7-.7" />
    </Svg>
  )
}

export function CheckIcon(props: IconProps) {
  return (
    <Svg size={14} strokeWidth={1.3} {...props}>
      <path d="m3 7.5 2.5 2.5L11 4.5" />
    </Svg>
  )
}

export function InfoIcon(props: IconProps) {
  return (
    <Svg size={14} strokeWidth={1.1} {...props}>
      <circle cx="7" cy="7" r="5.75" />
      <path d="M7 6.5v3.25" />
      <path d="M7 4.4h.01" strokeWidth={1.6} />
    </Svg>
  )
}

export function WarningIcon(props: IconProps) {
  return (
    <Svg size={14} strokeWidth={1.1} {...props}>
      <path d="M6.1 2.3a1 1 0 0 1 1.8 0l4.7 8.5a1 1 0 0 1-.9 1.45H2.3a1 1 0 0 1-.9-1.45Z" />
      <path d="M7 5.6v2.7" />
      <path d="M7 10.1h.01" strokeWidth={1.6} />
    </Svg>
  )
}

export function PageIcon(props: IconProps) {
  return (
    <Svg size={20} strokeWidth={1.25} {...props}>
      <path d="M5.5 2.75h5.75l3.5 3.5v10a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V3.75a1 1 0 0 1 1-1Z" />
      <path d="M11 2.75v3.75h3.75M7.5 10.5h5M7.5 13.5h3.5" />
    </Svg>
  )
}

export function SmileIcon(props: IconProps) {
  return (
    <Svg size={16} strokeWidth={1.1} {...props}>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M5.6 9.6a3 3 0 0 0 4.8 0" />
      <path d="M6 6.4h.01M10 6.4h.01" strokeWidth={1.6} />
    </Svg>
  )
}

export function FrownIcon(props: IconProps) {
  return (
    <Svg size={16} strokeWidth={1.1} {...props}>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M5.6 11a3 3 0 0 1 4.8 0" />
      <path d="M6 6.4h.01M10 6.4h.01" strokeWidth={1.6} />
    </Svg>
  )
}

export function EnterKeyIcon(props: IconProps) {
  return (
    <Svg size={12} strokeWidth={1.1} {...props}>
      <path d="M9.5 3v2.75a1.25 1.25 0 0 1-1.25 1.25H2.75M4.75 5 2.75 7l2 2" />
    </Svg>
  )
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <Svg size={12} strokeWidth={1.1} {...props}>
      <path d="M6 9.5v-7M3.25 5.25 6 2.5l2.75 2.75" />
    </Svg>
  )
}

export function ArrowDownIcon(props: IconProps) {
  return (
    <Svg size={12} strokeWidth={1.1} {...props}>
      <path d="M6 2.5v7M3.25 6.75 6 9.5l2.75-2.75" />
    </Svg>
  )
}

/** The 14px icon beside a sidebar group's label. */
export function GroupIcon({ icon, ...props }: IconProps & { icon: NavGroupIcon }) {
  return (
    <Svg size={14} strokeWidth={1.1} {...props}>
      {GROUP_PATHS[icon]}
    </Svg>
  )
}

const GROUP_PATHS: Record<NavGroupIcon, React.ReactNode> = {
  start: (
    <>
      <path d="M3 12.5V2" />
      <path d="M3 2.5h7.25l-1.5 2.75 1.5 2.75H3" />
    </>
  ),
  sales: (
    <>
      <path d="M1.75 11.5 5.25 8l2.5 2.5 4.5-5" />
      <path d="M9 5.5h3.25v3.25" />
    </>
  ),
  support: (
    <>
      <circle cx="7" cy="7" r="5.5" />
      <circle cx="7" cy="7" r="2.25" />
      <path d="m3.1 3.1 2.3 2.3M8.6 8.6l2.3 2.3M10.9 3.1 8.6 5.4M5.4 8.6l-2.3 2.3" />
    </>
  ),
  communication: (
    <path d="M2 3.25a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1H6.25L3.5 12V9.75H3a1 1 0 0 1-1-1Z" />
  ),
  work: (
    <>
      <rect x="2" y="2" width="10" height="10" rx="2" />
      <path d="m4.75 7 1.6 1.6L9.5 5.4" />
    </>
  ),
  finance: (
    <>
      <ellipse cx="7" cy="4" rx="4.5" ry="1.75" />
      <path d="M2.5 4v3c0 .97 2 1.75 4.5 1.75S11.5 7.97 11.5 7V4" />
      <path d="M2.5 7v3c0 .97 2 1.75 4.5 1.75S11.5 10.97 11.5 10V7" />
    </>
  ),
  web: (
    <>
      <path d="M4.5 4 1.75 7 4.5 10M9.5 4l2.75 3-2.75 3" />
      <path d="m8 2.5-2 9" />
    </>
  ),
  automation: <path d="M7.75 1.75 3 8h4l-.75 4.25L11 6H7Z" />,
  workspace: (
    <>
      <path d="M2 4h6M10.5 4H12M2 10h1.5M6 10h6" />
      <circle cx="9.25" cy="4" r="1.25" />
      <circle cx="4.75" cy="10" r="1.25" />
    </>
  ),
}
