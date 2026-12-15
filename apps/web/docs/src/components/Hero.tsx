import { Button } from '@/components/Button'
import { DocLink } from '@/components/DocLink'
import { HeroBackground } from '@/components/HeroBackground'
import blurCyanImage from '@/images/blur-cyan.png'
import blurIndigoImage from '@/images/blur-indigo.png'

const guides = [
  {
    title: 'Find your way around',
    href: '/getting-started/workspace-layout',
    description: 'The app rail, sidebars, search and notifications.',
  },
  {
    title: 'Invite your team',
    href: '/settings/team-and-permissions',
    description: 'Add teammates and decide what each of them can do.',
  },
  {
    title: 'Install apps',
    href: '/getting-started/install-apps',
    description: 'Add the apps your team needs from the App Store.',
  },
]

export function Hero() {
  return (
    <div className="overflow-hidden bg-slate-900 dark:-mt-19 dark:-mb-32 dark:pt-19 dark:pb-32">
      <div className="py-16 sm:px-2 lg:relative lg:px-0 lg:py-20">
        <div className="mx-auto grid max-w-2xl grid-cols-1 items-center gap-x-8 gap-y-16 px-4 lg:max-w-8xl lg:grid-cols-2 lg:px-8 xl:gap-x-16 xl:px-12">
          <div className="relative z-10 md:text-center lg:text-left">
            <img
              className="absolute right-full bottom-full -mr-72 -mb-56 opacity-50"
              src={blurCyanImage}
              alt=""
              width={530}
              height={530}
            />
            <div className="relative">
              <p className="text-sm font-semibold tracking-wide text-sky-400 uppercase">
                Help Center
              </p>
              <p className="mt-3 inline bg-linear-to-r from-indigo-200 via-sky-400 to-indigo-200 bg-clip-text font-display text-5xl tracking-tight text-transparent">
                How can we help?
              </p>
              <p className="mt-3 text-2xl tracking-tight text-slate-400">
                Step-by-step guides for every WeldSuite app, from your first
                workspace to invoices, support tickets and payroll.
              </p>
              <div className="mt-8 flex gap-4 md:justify-center lg:justify-start">
                <Button href="/getting-started">Get started</Button>
                <Button href="https://app.weldsuite.eu" variant="secondary">
                  Open WeldSuite
                </Button>
              </div>
            </div>
          </div>
          <div className="relative lg:static xl:pl-10">
            <div className="absolute inset-x-[-50vw] -top-32 -bottom-48 mask-[linear-gradient(transparent,white,white)] lg:-top-32 lg:right-0 lg:-bottom-32 lg:left-[calc(50%+14rem)] lg:mask-none dark:mask-[linear-gradient(transparent,white,transparent)] lg:dark:mask-[linear-gradient(white,white,transparent)]">
              <HeroBackground className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 lg:left-0 lg:translate-x-0 lg:translate-y-[-60%]" />
            </div>
            <div className="relative">
              <img
                className="absolute -top-64 -right-64"
                src={blurCyanImage}
                alt=""
                width={530}
                height={530}
              />
              <img
                className="absolute -right-44 -bottom-40"
                src={blurIndigoImage}
                alt=""
                width={567}
                height={567}
              />
              <div className="absolute inset-0 rounded-2xl bg-linear-to-tr from-sky-300 via-sky-300/70 to-blue-300 opacity-10 blur-lg" />
              <div className="absolute inset-0 rounded-2xl bg-linear-to-tr from-sky-300 via-sky-300/70 to-blue-300 opacity-10" />
              <div className="relative rounded-2xl bg-[#0A101F]/80 p-6 ring-1 ring-white/10 backdrop-blur-sm">
                <div className="absolute -top-px right-11 left-20 h-px bg-linear-to-r from-sky-300/0 via-sky-300/70 to-sky-300/0" />
                <div className="absolute right-20 -bottom-px left-11 h-px bg-linear-to-r from-blue-400/0 via-blue-400 to-blue-400/0" />
                <p className="text-sm font-medium text-sky-300">Popular guides</p>
                <ul className="mt-4 space-y-3">
                  {guides.map((guide) => (
                    <li
                      key={guide.href}
                      className="rounded-xl border border-white/10 bg-white/5 px-4 py-3"
                    >
                      <DocLink
                        href={guide.href}
                        className="block font-display text-base text-white hover:text-sky-200"
                      >
                        {guide.title}
                      </DocLink>
                      <p className="mt-1 text-sm text-slate-400">
                        {guide.description}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
