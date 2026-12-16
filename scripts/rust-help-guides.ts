/**
 * The help center's guides (apps/web/docs/src/content, help.weldsuite.eu) as
 * the Rust backend reads them: `rust/catalogs/help-guides.json`, written by
 * `pnpm rust:catalogs`. WeldAgent's side panel searches and reads them
 * (`rust/modules/agent/src/assistant/help.rs`), so it can say where a setting
 * is and how a feature works.
 *
 * Each guide is cut at its `##` headings, each part with the id the help
 * site gives that heading (its link anchor). The text stays Markdown; the
 * Markdoc tags become what they say in words (a callout's title, a quick
 * link) or go (figures, videos, the lead marker).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import Markdoc, { type Node, type RenderableTreeNode } from '@markdoc/markdoc';
import yaml from 'js-yaml';

import { navigation } from '../apps/web/docs/src/lib/navigation';
import { listPages } from '../apps/web/docs/src/markdoc/plugin';
import { config } from '../apps/web/docs/src/markdoc/schema';

// Markdoc is CommonJS on Node: its values come from the default export.
const { Tag } = Markdoc;

/** The help site the guides' links point at. */
export const HELP_SITE = 'https://help.weldsuite.eu';

export interface GuideSection {
  /** The heading's id on the help site (`#id`); null for the text before the first heading. */
  id: string | null;
  title: string | null;
  text: string;
}

export interface Guide {
  /** The page's path on the help site, `/settings/activity-log`. */
  path: string;
  /** The help site's sidebar section the page is in: `WeldCRM`, `Settings`. */
  app: string;
  title: string;
  description: string;
  sections: GuideSection[];
}

/** A Markdoc attribute's value in a tag's source (`title="Before you start"`). */
function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(String.raw`\b${name}="([^"]*)"`).exec(tag);
  return match?.[1];
}

/**
 * A guide's Markdown without its Markdoc tags: a callout's title stays as a
 * bold line, a quick link becomes a list item, figures, videos and markers go.
 */
export function plainMarkdown(source: string): string {
  const lines: string[] = [];
  for (const line of source.split('\n')) {
    const text = line
      .replaceAll(/\{%\s*quick-link\b[^%]*\/%\}/g, (tag) => {
        const title = attribute(tag, 'title') ?? '';
        const href = attribute(tag, 'href') ?? '';
        const description = attribute(tag, 'description');
        const after = description ? ': ' + description : '';
        return `- [${title}](${href})${after}`;
      })
      .replaceAll(/\{%\s*callout\b[^%]*%\}/g, (tag) => {
        const title = attribute(tag, 'title');
        return title ? `**${title}**` : '';
      })
      .replaceAll(/\{%[^%]*%\}/g, '')
      .trimEnd();
    // Horizontal rules only separate parts on the page.
    if (text.trim() === '---') continue;
    // One empty line between blocks, none where a tag stood alone.
    if (text.trim() === '' && (lines.length === 0 || lines.at(-1) === '')) continue;
    lines.push(text);
  }
  while (lines.at(-1) === '') lines.pop();
  return lines.join('\n');
}

/** Every heading node of the page, in document order. */
function headingNodes(node: Node, out: Node[] = []): Node[] {
  if (node.type === 'heading') out.push(node);
  for (const child of node.children) headingNodes(child, out);
  return out;
}

/** The `h2` tags of the page as the help site renders it, in order: their ids. */
function renderedH2Ids(tree: RenderableTreeNode, out: string[] = []): string[] {
  if (Tag.isTag(tree)) {
    if (tree.name === 'h2' && typeof tree.attributes.id === 'string') out.push(tree.attributes.id);
    for (const child of tree.children) renderedH2Ids(child, out);
  } else if (Array.isArray(tree)) {
    for (const child of tree) renderedH2Ids(child, out);
  }
  return out;
}

function frontmatterOf(ast: Node): Record<string, unknown> {
  const source = ast.attributes.frontmatter;
  const data = typeof source === 'string' ? yaml.load(source) : null;
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
}

/** One page cut at its `##` headings, each part with the id the site gives it. */
export function guideOf(source: string, pagePath: string, app: string): Guide {
  const normalized = source.replaceAll('\r\n', '\n');
  const ast = Markdoc.parse(normalized);
  const frontmatter = frontmatterOf(ast);
  const ids = renderedH2Ids(Markdoc.transform(ast, config));
  const lines = normalized.split('\n');
  const h2s = headingNodes(ast).filter((node) => node.attributes.level === 2);
  if (h2s.length !== ids.length) {
    throw new Error(`${pagePath}: ${h2s.length} level-2 headings but ${ids.length} rendered`);
  }
  // Where the content starts: after the frontmatter's closing `---`.
  let start = 0;
  if (lines[0] === '---') {
    const close = lines.indexOf('---', 1);
    start = close < 0 ? 0 : close + 1;
  }
  const cuts = h2s.map((node, index) => {
    const line = node.lines[0];
    if (line === undefined || !lines[line]?.startsWith('## ')) {
      throw new Error(`${pagePath}: cannot place the heading "${String(ids[index])}"`);
    }
    return { line, id: ids[index] ?? null, title: lines[line].slice(3).trim() };
  });
  const sections: GuideSection[] = [];
  const intro = plainMarkdown(lines.slice(start, cuts[0]?.line ?? lines.length).join('\n'));
  if (intro) sections.push({ id: null, title: null, text: intro });
  cuts.forEach((cut, index) => {
    const end = cuts[index + 1]?.line ?? lines.length;
    sections.push({
      id: cut.id,
      title: plainMarkdown(cut.title),
      text: plainMarkdown(lines.slice(cut.line + 1, end).join('\n')),
    });
  });
  return {
    path: pagePath,
    app,
    title: typeof frontmatter.title === 'string' ? frontmatter.title : pagePath,
    description: typeof frontmatter.description === 'string' ? frontmatter.description : '',
    sections,
  };
}

/** The sidebar section a page is listed in (`/weldcrm/sequences` → `WeldCRM`). */
function appOf(pagePath: string): string {
  for (const group of navigation) {
    if (group.links.some((link) => link.href === pagePath)) return group.title;
  }
  return '';
}

/** Every guide of the help site, by path. */
export function helpGuidesCatalog(repo: string): { site: string; guides: Guide[] } {
  const dir = path.join(repo, 'apps', 'web', 'docs', 'src', 'content');
  const guides = listPages(dir).map(({ file, url }) => guideOf(readFileSync(file, 'utf8'), url, appOf(url)));
  return { site: HELP_SITE, guides };
}
