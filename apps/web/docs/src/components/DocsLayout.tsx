import { DocsHeader } from '@/components/DocsHeader'
import { PrevNextLinks } from '@/components/PrevNextLinks'
import { Prose } from '@/components/Prose'
import { TableOfContents } from '@/components/TableOfContents'
import { type Page } from '@/lib/pages'
import { MarkdocContent } from '@/markdoc/render'

export function DocsLayout({ page }: Readonly<{ page: Page }>) {
  return (
    <>
      <div className="max-w-2xl min-w-0 flex-auto px-4 py-16 lg:max-w-none lg:pr-0 lg:pl-8 xl:px-16">
        <article>
          <DocsHeader title={page.title} />
          <Prose>
            <MarkdocContent content={page.content} />
          </Prose>
        </article>
        <PrevNextLinks />
      </div>
      <TableOfContents tableOfContents={page.tableOfContents} />
    </>
  )
}
