import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  Avatar,
  DetailPanel,
  DetailPanelHeader,
  EmptyState,
  EmptyStateIllustration,
  EntityGrid,
  FilterPills,
  PropertyRow,
  PropertyList,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  initialsOf,
  type EntityGridProps,
} from './index';

interface Person {
  id: string;
  name: string;
  status: string | null;
  tags: string[];
  email: string | null;
}

const people: Person[] = [
  { id: 'p1', name: 'Sam Rivera', status: 'Unpaid', tags: ['Knee'], email: null },
  { id: 'p2', name: 'Ada', status: 'Mystery', tags: [], email: 'ada@example.com' },
];

function grid(overrides: Partial<EntityGridProps<Person>> = {}): string {
  const props: EntityGridProps<Person> = {
    config: {
      entityName: 'Client',
      entityNamePlural: 'Clients',
      getEntityId: (p) => p.id,
      getEntityName: (p) => p.name,
      showAvatar: true,
      enableRowSelection: true,
      columns: [
        { id: 'name', name: 'Name', type: 'text', width: 240, getValue: (p) => p.name },
        {
          id: 'status',
          name: 'Status',
          type: 'single-select',
          width: 140,
          getValue: (p) => p.status,
          selectConfig: { Unpaid: { label: 'Unpaid', color: 'red', bg: 'pink' } },
        },
        { id: 'tags', name: 'Limitations', type: 'multi-select', width: 160, getValue: (p) => p.tags },
        { id: 'email', name: 'Email', type: 'email', width: 200, getValue: (p) => p.email },
      ],
    },
    actions: {
      onUpdateEntity: async () => ({ success: true }),
      onRowClick: () => undefined,
      onCreateEntity: () => undefined,
    },
    entities: people,
    ...overrides,
  };
  return renderToStaticMarkup(h(EntityGrid<Person>, props));
}

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

describe('EntityGrid, as the platform lists records', () => {
  it('puts Sort and Filter on the left and New last on the right', () => {
    const html = grid({
      labels: { newEntity: 'Add client', sort: 'Sorteren' },
      filterConfigs: [{ field: 'status', label: 'Status', options: [] }],
      activeFilters: [],
      onFiltersChange: () => undefined,
      filterLabels: { filter: 'Filteren' },
    });
    const left = html.slice(html.indexOf('wui-egrid-toolbar__left'), html.indexOf('wui-egrid-toolbar__right'));
    const right = html.slice(html.indexOf('wui-egrid-toolbar__right'), html.indexOf('wui-egrid-scroll'));
    expect(left).toContain('Sorteren');
    expect(left).toContain('Filteren');
    expect(right.indexOf('aria-label="Search"')).toBeLessThan(right.indexOf('Export CSV'));
    expect(right.indexOf('Export CSV')).toBeLessThan(right.indexOf('Add client'));
  });

  it('keeps the name of Export when a narrow toolbar shows only its icon', () => {
    const html = grid({ labels: { export: 'CSV exporteren' } });
    expect(html).toMatch(
      /<button[^>]*class="[^"]*wui-egrid-export[^"]*" title="CSV exporteren">.*?<span class="wui-egrid-export__label">CSV exporteren<\/span><\/button>/,
    );
    const label = /\.wui-egrid-export__label \{([^}]*)\}/.exec(css)?.[1];
    expect(label).toContain('clip-path');
    expect(label).not.toContain('display');
  });

  it('marks the filters as active only when there are some, for their own line', () => {
    const filters = {
      filterConfigs: [{ field: 'status', label: 'Status', options: [] }],
      onFiltersChange: () => undefined,
    };
    expect(grid({ ...filters, activeFilters: [] })).not.toContain('wui-elist-filters--active');
    expect(
      grid({ ...filters, activeFilters: [{ id: 'f1', field: 'status', operator: 'is', value: 'Unpaid' }] }),
    ).toContain('class="wui-elist-filters wui-elist-filters--active"');
  });

  it('shows the name with an avatar and a checkbox in the first column', () => {
    const html = grid();
    expect(html).toContain('wui-egrid-td--primary');
    expect(html).toContain('>SR<');
    expect(html).toContain('aria-label="Select Sam Rivera"');
    expect(html).toContain('aria-label="Select all"');
    expect(html).toMatch(/<button type="button" class="wui-egrid-primary__name">Sam Rivera<\/button>/);
  });

  it('draws statuses as pills, secondary when the option has no colours', () => {
    const html = grid();
    expect(html).toContain('class="wui-egrid-pill" style="color:red;background:pink">Unpaid<');
    expect(html).toContain('class="wui-egrid-pill wui-egrid-pill--plain">Mystery<');
    expect(html).toContain('class="wui-egrid-pill wui-egrid-pill--plain">Knee<');
  });

  it('leaves an empty cell empty', () => {
    expect(grid()).not.toContain('—');
  });

  it('shows the empty state instead of the table when there are no records', () => {
    const html = grid({ entities: [], emptyState: h('p', null, 'No clients yet') });
    expect(html).toContain('No clients yet');
    expect(html).not.toContain('<table');
  });

  it('outlines the record whose panel is open', () => {
    expect(grid({ activeEntityId: 'p2' })).toContain('wui-egrid-row--active');
  });
});

describe('FilterPills', () => {
  it('speaks the app language', () => {
    const html = renderToStaticMarkup(
      h(FilterPills, {
        filters: [{ id: 'f1', field: 'status', operator: 'is', value: '' }],
        filterConfigs: [{ field: 'status', label: 'Status', options: [] }],
        onFiltersChange: () => undefined,
        labels: {
          operators: { is: 'is gelijk aan' } as never,
          selectValue: (field: string) => `Kies ${field}`,
          removeFilter: 'Filter weghalen',
          addFilter: 'Filter toevoegen',
        },
      }),
    );
    expect(html).toContain('is gelijk aan');
    expect(html).toContain('Kies Status');
    expect(html).toContain('aria-label="Filter weghalen"');
    expect(html).toContain('aria-label="Filter toevoegen"');
  });
});

describe('Avatar', () => {
  it('takes the first and last initial', () => {
    expect(initialsOf('Sam  Rivera (sample)')).toBe('SR');
    expect(initialsOf('Ada Lovelace King')).toBe('AK');
    expect(initialsOf('ada')).toBe('A');
    expect(initialsOf('  ')).toBe('?');
  });

  it('shows the picture when there is one', () => {
    const html = renderToStaticMarkup(h(Avatar, { name: 'Ada', src: 'https://example.com/a.png', size: 32 }));
    expect(html).toContain('src="https://example.com/a.png"');
    expect(html).toContain('--wui-avatar-size:32px');
  });
});

describe('Tabs', () => {
  it('marks the selected tab and renders only its panel', () => {
    const html = renderToStaticMarkup(
      h(
        Tabs,
        { value: 'notes', onValueChange: () => undefined },
        h(
          TabList,
          { 'aria-label': 'Sam Rivera' },
          h(Tab, { value: 'details' }, 'Details'),
          h(Tab, { value: 'notes', count: 3 }, 'Notes'),
        ),
        h(TabPanel, { value: 'details' }, 'the details'),
        h(TabPanel, { value: 'notes' }, 'the notes'),
      ),
    );
    expect(html).toContain('role="tablist" aria-label="Sam Rivera"');
    expect(html).toMatch(/aria-selected="false" tabindex="-1"[^>]*>.*?Details/);
    expect(html).toMatch(/aria-selected="true" tabindex="0"[^>]*>.*?Notes/);
    expect(html).toContain('class="wui-tabs__count">3<');
    expect(html).toContain('the notes');
    expect(html).not.toContain('the details');
    const tabId = /id="([^"]+)" data-value="notes"/.exec(html)?.[1];
    expect(html).toContain(`aria-labelledby="${tabId}"`);
  });
});

describe('DetailPanel', () => {
  it('names the panel and its controls', () => {
    const html = renderToStaticMarkup(
      h(
        DetailPanel,
        { 'aria-label': 'Sam Rivera', width: 420, onClose: () => undefined },
        h(DetailPanelHeader, {
          title: 'Sam Rivera',
          onClose: () => undefined,
          onNext: () => undefined,
          labels: { close: 'Sluiten', next: 'Volgende' },
        }),
      ),
    );
    expect(html).toContain('<aside data-slot="detail-panel" aria-label="Sam Rivera"');
    expect(html).toContain('--wui-panel-width:420px');
    expect(html).toContain('aria-label="Volgende"');
    expect(html).toContain('aria-label="Sluiten"');
    expect(html).not.toContain('aria-label="Previous record"');
  });
});

describe('PropertyRow', () => {
  it('shows the placeholder for an empty value', () => {
    const html = renderToStaticMarkup(
      h(
        PropertyList,
        null,
        h(PropertyRow, { label: 'Weight', placeholder: 'Set weight…' }, null),
        h(PropertyRow, { label: 'Plan' }, 'Personal training'),
      ),
    );
    expect(html).toContain('class="wui-props__placeholder">Set weight…<');
    expect(html).toContain('<dd class="wui-props__value">Personal training</dd>');
  });
});

describe('EmptyState', () => {
  it('has a rule for every class it draws, with an illustration as its icon', () => {
    const html = renderToStaticMarkup(
      h(EmptyState, {
        title: 'No plans yet',
        description: 'Add the plans you sell.',
        icon: h(EmptyStateIllustration, null, h('svg')),
      }),
    );
    const classes = new Set(
      [...html.matchAll(/class="([^"]+)"/g)].flatMap((match) => match[1].split(/\s+/)).filter((name) => name.startsWith('wui-')),
    );
    expect(classes.size).toBeGreaterThan(4);
    for (const name of classes) {
      expect(css, name).toContain(`.${name}`);
    }
  });
});

describe('Touch screens', () => {
  it('gives every kind of field 16px text, which iPhones do not zoom in on', () => {
    const touch = css.slice(css.indexOf('@media (pointer: coarse)'));
    const fields = /([^{}]*)\{\s*font-size: max\(1rem, 16px\);/.exec(touch.slice(touch.indexOf('{') + 1))?.[1] ?? '';
    for (const name of [
      'wui-input',
      'wui-select',
      'wui-textarea',
      'wui-egrid-editor-input',
      'wui-egrid-editor-select',
      'wui-egrid-search__input',
      'wui-elist-filter-search-input',
    ]) {
      expect(fields, name).toMatch(new RegExp(`\\.${name}\\b`));
    }
  });
});
