/** Links between the files that are brought in, as links between their pages. */

/** The key of the file `href` points at from the file `from`; `null` when it goes elsewhere. */
export function linkedKey(href: string, from: string): string | null {
  // An address of its own (https:, mailto:), from the top of a site, or a place on the same page.
  if (!href || /^(?:[a-z][a-z\d+.-]*:|[/#?])/i.test(href)) return null;
  let path = href.split(/[?#]/, 1)[0] ?? '';
  try {
    path = decodeURIComponent(path);
  } catch {
    // A loose % in a file name: the name is as it stands.
  }
  const at = from.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (part === '..') at.pop();
    else if (part && part !== '.') at.push(part);
  }
  return at.join('/').replace(/\.[^./]+$/, '');
}

/** The blocks with the links to other files pointing at their pages; `null` when there are none. */
export function withPageLinks(blocks: Record<string, unknown>[], from: string, made: ReadonlyMap<string, string>): Record<string, unknown>[] | null {
  let changed = false;
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const out = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, walk(value)]));
    if (out.type === 'link' && typeof out.href === 'string') {
      const key = linkedKey(out.href, from);
      const id = key === null ? undefined : made.get(key);
      if (id) {
        out.href = `/weldknow/page/${id}`;
        changed = true;
      }
    }
    return out;
  };
  const linked = walk(blocks) as Record<string, unknown>[];
  return changed ? linked : null;
}
