import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EntityList } from './entity-list';
import type { GroupConfig } from './types';

// The group options of EntityList (empty groups, footer, wrapper, folding),
// rendered to markup: these tests run in node.

interface Row {
  id: string;
  title: string;
  section: string;
}

const rows: Row[] = [
  { id: 'a', title: 'Alpha', section: 'one' },
  { id: 'b', title: 'Beta', section: 'one' },
];

function render(groups: GroupConfig<Row>[]): string {
  return renderToStaticMarkup(
    createElement(EntityList<Row>, {
      items: rows,
      isLoading: false,
      filters: [],
      hideTopBar: true,
      groups,
      renderRow: (row: Row) => createElement('div', { key: row.id, 'data-row': row.id }, row.title),
    }),
  );
}

const inSection = (section: string) => (row: Row) => row.section === section;

describe('EntityList groups', () => {
  it('leaves out an empty group unless it asks to stay, then shows its empty content', () => {
    const html = render([
      { id: 'one', label: 'One', sortOrder: 0, filter: inSection('one') },
      { id: 'two', label: 'Two', sortOrder: 1, filter: inSection('two') },
      { id: 'three', label: 'Three', sortOrder: 2, filter: inSection('three'), showWhenEmpty: true, emptyContent: 'Nothing here' },
    ]);
    expect(html).toContain('One');
    expect(html).not.toContain('Two');
    expect(html).toContain('Three');
    expect(html).toContain('Nothing here');
  });

  it('wraps the rows, or the empty content, and puts the footer under them', () => {
    const wrap = (content: unknown) => createElement('section', { 'data-zone': '' }, content as never);
    const html = render([
      { id: 'one', label: 'One', sortOrder: 0, filter: inSection('one'), renderItems: wrap, footer: createElement('p', null, 'Add one') },
      { id: 'two', label: 'Two', sortOrder: 1, filter: inSection('two'), showWhenEmpty: true, emptyContent: 'Empty two', renderItems: wrap },
    ]);
    expect(html).toMatch(/<section data-zone="">.*Alpha.*Beta.*<\/section><p>Add one<\/p>/);
    expect(html).toMatch(/<section data-zone="">Empty two<\/section>/);
  });

  it('makes the name a fold button, and a folded group shows its header only', () => {
    const toggle = () => {};
    const open = render([
      { id: 'one', label: 'One', sortOrder: 0, filter: inSection('one'), onToggleCollapsed: toggle, footer: 'Add one' },
    ]);
    expect(open).toMatch(/<button[^>]*aria-expanded="true"[^>]*>.*One<\/button>/);
    expect(open).toContain('Alpha');
    expect(open).toContain('Add one');

    const folded = render([
      { id: 'one', label: 'One', sortOrder: 0, filter: inSection('one'), onToggleCollapsed: toggle, collapsed: true, footer: 'Add one' },
      { id: 'two', label: 'Two', sortOrder: 1, filter: inSection('two'), showWhenEmpty: true, emptyContent: 'Empty two', collapsed: true },
    ]);
    expect(folded).toMatch(/<button[^>]*aria-expanded="false"[^>]*>.*One<\/button>/);
    expect(folded).not.toContain('Alpha');
    expect(folded).not.toContain('Add one');
    expect(folded).toContain('Two');
    expect(folded).not.toContain('Empty two');
  });

  it('keeps a plain name without a fold handler', () => {
    const html = render([{ id: 'one', label: 'One', sortOrder: 0, filter: inSection('one') }]);
    expect(html).not.toContain('aria-expanded');
  });
});
