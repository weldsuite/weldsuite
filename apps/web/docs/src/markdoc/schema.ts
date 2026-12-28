// Markdoc's schema for the help pages: what each node and tag of a page
// becomes. Build time only (./plugin.ts compiles every page with it). A
// `render` name is a component of ./render.tsx, which the browser and the
// server render the compiled page with.

import Markdoc, { type Config, type Node } from '@markdoc/markdoc'
import { slugifyWithCounter } from '@sindresorhus/slugify'

// Markdoc is CommonJS on Node: its values come from the default export.
const { nodes: defaultNodes, Tag } = Markdoc

/** One counter per page, so a page's repeated headings get `-1`, `-2`, … ids. */
const slugifiers = new WeakMap<Config, ReturnType<typeof slugifyWithCounter>>()

export const config: Config = {
  nodes: {
    // The page's layout (title, table of contents) wraps the content, so the
    // document itself renders as its children alone.
    document: {
      ...defaultNodes.document,
      transform(node: Node, config: Config) {
        slugifiers.set(config, slugifyWithCounter())
        return node.transformChildren(config)
      },
    },
    heading: {
      ...defaultNodes.heading,
      transform(node: Node, config: Config) {
        const slugify = slugifiers.get(config) ?? slugifyWithCounter()
        const attributes = node.transformAttributes(config)
        const children = node.transformChildren(config)
        const text = children.filter((child) => typeof child === 'string').join(' ')
        const id = (attributes.id as string | undefined) ?? slugify(text)
        return new Tag(`h${node.attributes.level}`, { ...attributes, id }, children)
      },
    },
    th: {
      ...defaultNodes.th,
      attributes: {
        ...defaultNodes.th.attributes,
        scope: { type: String, default: 'col' },
      },
    },
    fence: {
      render: 'Fence',
      attributes: { language: { type: String } },
    },
    // A link to another page navigates in the app instead of loading the page again.
    link: {
      ...defaultNodes.link,
      render: 'DocLink',
    },
  },
  tags: {
    callout: {
      attributes: {
        title: { type: String },
        type: {
          type: String,
          default: 'note',
          matches: ['note', 'warning'],
          errorLevel: 'critical',
        },
      },
      render: 'Callout',
    },
    figure: {
      selfClosing: true,
      attributes: {
        src: { type: String },
        alt: { type: String },
        caption: { type: String },
      },
      render: 'Figure',
    },
    video: {
      selfClosing: true,
      attributes: {
        src: { type: String },
        poster: { type: String },
        title: { type: String },
        caption: { type: String },
      },
      render: 'Video',
    },
    // Marks where a new screenshot is needed (the help-center-updates skill writes it):
    // for whoever captures it, nothing on the page.
    screenshot: {
      selfClosing: true,
      attributes: { shows: { type: String, required: true } },
      transform: () => null,
    },
    'quick-links': {
      render: 'QuickLinks',
    },
    'quick-link': {
      selfClosing: true,
      render: 'QuickLink',
      attributes: {
        title: { type: String },
        description: { type: String },
        icon: { type: String },
        href: { type: String },
      },
    },
  },
}
