import { pages } from 'virtual:docs-pages'

import { DocLink } from '@/components/DocLink'
import { PageCard } from '@/components/DocsLayout'
import { API_REFERENCE_URL } from '@/components/Header'
import { ChevronRightIcon, GroupIcon } from '@/components/icons'
import { Line } from '@/components/Line'
import { PopularSearch, SearchButton } from '@/components/Search'
import { groups, sectionPages } from '@/lib/navigation'

const POPULAR_SEARCHES = ['invoices', 'domains', 'email']

const START_LINKS = sectionPages(groups[0]!.sections[0]!)

/** A card's 44px icon: a group's line icon, drawn large. */
function CardIcon({ icon }: Readonly<{ icon: React.ComponentProps<typeof GroupIcon>['icon'] }>) {
  return (
    <GroupIcon
      icon={icon}
      strokeWidth={0.4}
      className="relative size-11 shrink-0 text-secondary-foreground max-lg:size-10"
    />
  )
}

export function Home({ description }: Readonly<{ description?: string }>) {
  return (
    <main className="grid grid-cols-18">
      <section className="col-[2/-3] flex flex-col items-center pt-19 pb-10 max-lg:col-span-full max-lg:pt-10">
        <DocLink
          href="/getting-started"
          className="pill-link group relative inline-flex rounded-full border border-weak-stroke bg-primary-background"
        >
          <span className="relative flex items-center gap-x-0.5 rounded-full py-[5px] pr-[7px] pl-[11px] text-[13px]/[18px] font-medium text-secondary-foreground">
            New to WeldSuite? Start here
            <ChevronRightIcon className="text-accent-foreground transition-transform duration-200 group-hover:translate-x-0.5" />
          </span>
        </DocLink>
        <h1 className="mt-3 max-w-[15em] text-center font-display text-heading-lg text-balance max-lg:text-heading-md xl:max-w-[13em] xl:text-heading-xl">
          How can we help?
        </h1>
        <p className="mt-4 max-w-[18em] text-center text-base text-pretty text-accent-foreground lg:mt-6 lg:text-lg">
          {description}
        </p>
        <div className="mt-10 flex w-full max-w-[558px] flex-col items-center md:mt-8">
          <SearchButton variant="hero" />
          <div className="mt-4 flex items-center gap-x-2.5 gap-y-2 text-accent-foreground max-lg:flex-col md:mt-5">
            <p className="shrink-0 text-sm">Popular searches:</p>
            <div className="flex flex-wrap justify-center gap-2">
              {POPULAR_SEARCHES.map((query) => (
                <PopularSearch key={query} query={query} />
              ))}
            </div>
          </div>
        </div>

        <ul className="mt-25 grid w-full grid-cols-3 gap-5 max-xl:gap-4 max-lg:mt-15 max-md:grid-cols-1">
          <li className="flex *:flex-1">
            <PageCard
              href="/getting-started"
              title="Getting started"
              description={pages['/getting-started']?.description}
              icon={<CardIcon icon="start" />}
            />
          </li>
          <li className="flex *:flex-1">
            <PageCard
              href="/settings"
              title="Settings"
              description={pages['/settings']?.description}
              icon={<CardIcon icon="workspace" />}
            />
          </li>
          <li className="flex *:flex-1">
            <PageCard
              href={API_REFERENCE_URL}
              title="API reference"
              description="Build on WeldSuite with the public API, webhooks and the MCP server."
              icon={<CardIcon icon="web" />}
            />
          </li>
        </ul>

        <Line className="my-25 block max-md:my-15" />

        <div className="flex justify-between gap-x-16 gap-y-10 self-stretch max-xl:flex-col">
          <div className="w-full xl:max-w-96">
            <h2 className="font-display text-heading-md">
              Get started <span className="text-[#727B84]">with</span>
              <br />
              <span className="text-[#727B84]">WeldSuite.</span>
            </h2>
            <p className="mt-3 text-tertiary-foreground">
              New to WeldSuite? These guides walk you through the basics.
            </p>
          </div>
          <div className="flex flex-col xl:w-100">
            <ol>
              {START_LINKS.map((link, index) => (
                <li
                  key={link.href}
                  className="border-b border-white-500 pt-8 pb-[31px] first-of-type:pt-0"
                >
                  <DocLink href={link.href} className="group -m-2 flex gap-x-8 rounded-xl p-2">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-white-400 text-sm text-accent-foreground shadow-[0_2px_4px_rgba(28,40,64,.04),0_1px_2px_-1px_rgba(28,40,64,.08)] transition-colors duration-300 group-hover:border-black-700">
                      {index + 1}
                    </span>
                    <span className="flex flex-col">
                      <span className="font-semibold text-balance">{link.title}</span>
                      <span className="mt-0.5 line-clamp-2 text-balance text-tertiary-foreground transition-colors duration-300 group-hover:text-secondary-foreground">
                        {pages[link.href]?.description}
                      </span>
                    </span>
                  </DocLink>
                </li>
              ))}
            </ol>
            <DocLink
              href="/getting-started"
              className="-m-px mt-7 inline-block w-fit rounded-sm p-px text-caption-foreground transition-colors hover:text-black-800 active:text-accent-foreground"
            >
              See all articles…
            </DocLink>
          </div>
        </div>

      </section>
    </main>
  )
}
