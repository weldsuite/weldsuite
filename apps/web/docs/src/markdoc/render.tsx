// Renders a page's Markdoc tree (the JSON the plugin compiled) with React.
// A small copy of Markdoc's own React renderer, so the browser bundle needs
// no Markdoc: tag names are HTML elements, or a component of the schema's
// `render` (./schema.ts).

import { createElement, Fragment, type ElementType, type ReactNode } from 'react'
import type { RenderableTreeNode, Tag } from '@markdoc/markdoc'

import { Callout } from '@/components/Callout'
import { DocLink } from '@/components/DocLink'
import { Fence } from '@/components/Fence'
import { Figure } from '@/components/Figure'
import { Heading2, Table } from '@/components/Heading'
import { QuickLink, QuickLinks } from '@/components/QuickLinks'
import { Video } from '@/components/Video'

// Components by name: the schema's `render` names, and the HTML elements a
// page shows differently (a section heading with its link, a table that
// scrolls on its own).
const components: Record<string, ElementType> = {
  h2: Heading2,
  table: Table,
  Callout,
  DocLink,
  Fence,
  Figure,
  QuickLink,
  QuickLinks,
  Video,
}

function isTag(node: unknown): node is Tag {
  return (
    typeof node === 'object' &&
    node !== null &&
    !Array.isArray(node) &&
    (node as { $$mdtype?: unknown }).$$mdtype === 'Tag'
  )
}

/** An attribute's value; a tag in it (rare) renders as an element. */
function renderValue(value: unknown): unknown {
  if (isTag(value)) return renderNode(value)
  if (Array.isArray(value)) return value.map(renderValue)
  return value
}

function renderNode(node: RenderableTreeNode): ReactNode {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return null
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return node
  }
  if (Array.isArray(node)) {
    return createElement(Fragment, null, ...node.map(renderNode))
  }
  if (!isTag(node)) {
    return null
  }
  const { name, attributes = {}, children = [] } = node
  const props: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(attributes)) {
    props[key === 'class' ? 'className' : key] = renderValue(value)
  }
  return createElement(components[name] ?? name, props, ...children.map(renderNode))
}

export function MarkdocContent({ content }: Readonly<{ content: RenderableTreeNode }>) {
  return renderNode(content)
}
