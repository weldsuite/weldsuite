import { createFileRoute } from '@tanstack/react-router'
import { FormRoute } from '@/components/form-route'
import { formHeadMeta, formMeta } from '@/lib/seo'
import { getPathPage } from '@/lib/page-data'

/**
 * `/<path>`: on a workspace's custom domain, the form its owner gave that
 * address (`forms.acme.com/contact`), rendered as `/f/<publicId>` renders it
 * with the same `?embed=<mode>`. Not found anywhere else.
 */
export const Route = createFileRoute('/$path')({
  loaderDeps: ({ search }) => ({ embed: typeof (search as Record<string, unknown>).embed === 'string' ? ((search as Record<string, unknown>).embed as string) : undefined }),
  loader: ({ params, deps }) => getPathPage({ data: { path: params.path, ...(deps.embed ? { embed: deps.embed } : {}) } }),
  head: ({ loaderData }) => {
    if (!loaderData || loaderData.kind !== 'ready') return { meta: [{ name: 'robots', content: 'noindex' }] }
    const { form, strings } = loaderData
    const meta = formMeta(form)
    return {
      meta: [
        ...formHeadMeta(meta, null, form.branding.workspaceName || strings.meta.landingTitle),
        // A form is for the people it was sent to, not for a search index.
        { name: 'robots', content: 'noindex, nofollow' },
      ],
    }
  },
  component: PathRoute,
})

function PathRoute() {
  const data = Route.useLoaderData()
  return <FormRoute data={data} />
}
