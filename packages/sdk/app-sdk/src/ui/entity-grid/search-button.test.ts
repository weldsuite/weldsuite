// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityGrid, type EntityGridProps } from '../index';

interface Person {
  id: string;
  name: string;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onRowClick = vi.fn();
const onExportCSV = vi.fn(async () => undefined);

const props: EntityGridProps<Person> = {
  config: {
    entityName: 'Client',
    entityNamePlural: 'Clients',
    getEntityId: (p) => p.id,
    getEntityName: (p) => p.name,
    columns: [{ id: 'name', name: 'Name', type: 'text', width: 240, getValue: (p) => p.name }],
  },
  actions: { onUpdateEntity: async () => ({ success: true }), onRowClick, onExportCSV },
  entities: [
    { id: 'p1', name: 'Sam Rivera' },
    { id: 'p2', name: 'Ada' },
  ],
};

function get<T extends HTMLElement>(selector: string): T {
  const node = host.querySelector<T>(selector);
  if (!node) throw new Error(`No ${selector}`);
  return node;
}

const field = () => host.querySelector<HTMLInputElement>('.wui-egrid-search__input');

function mouse(target: HTMLElement, type: 'mousedown' | 'click') {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  });
}

function blur() {
  act(() => field()?.blur());
}

function type(value: string) {
  const input = get<HTMLInputElement>('.wui-egrid-search__input');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(h(EntityGrid<Person>, props)));
  mouse(get('button[aria-label="Search"]'), 'click');
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('The grid search field', () => {
  it('opens with the focus in it', () => {
    expect(field()).not.toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it('stays until the click when a row is pressed, and the row opens', () => {
    const row = get('.wui-egrid-primary__name');
    mouse(row, 'mousedown');
    blur();
    expect(field()).not.toBeNull();
    mouse(row, 'click');
    expect(field()).toBeNull();
    expect(onRowClick).toHaveBeenCalledWith(props.entities[0]);
  });

  it('closes at once when the focus leaves by keyboard', () => {
    blur();
    expect(field()).toBeNull();
  });

  it('stays open when the press is in the field itself', () => {
    const input = get('.wui-egrid-search__input');
    mouse(input, 'mousedown');
    mouse(input, 'click');
    expect(field()).not.toBeNull();
  });

  it('stays open with a search in it, and Escape clears and closes it', () => {
    type('ada');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
    const row = get('.wui-egrid-primary__name');
    mouse(row, 'mousedown');
    blur();
    mouse(row, 'click');
    expect(field()?.value).toBe('ada');
    act(() => {
      field()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(field()).toBeNull();
    expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
  });

  it('closes on the click that exports, which still exports', () => {
    const button = get('.wui-egrid-export');
    mouse(button, 'mousedown');
    blur();
    mouse(button, 'click');
    expect(field()).toBeNull();
    expect(onExportCSV).toHaveBeenCalledOnce();
  });
});
