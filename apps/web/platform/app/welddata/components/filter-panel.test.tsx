/** The filters of Find Leads hand back what the search takes. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { WelddataFilterDef } from '../lib/filters-catalog';

vi.mock('@/hooks/queries/use-welddata-queries', () => ({
  useWelddataLists: () => ({
    data: { data: [{ id: 'L1', name: 'People', kind: 'person' }, { id: 'L2', name: 'Firms', kind: 'company' }] },
  }),
}));
vi.mock('./filter-location-input', () => ({ FilterLocationInput: () => null }));
vi.mock('./filter-country-select', () => ({ FilterCountrySelect: () => null }));

import { FilterPanel, type FilterValues } from './filter-panel';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const handlers = { onChange: vi.fn(), onClear: vi.fn(), onKindChange: vi.fn(), onExcludeListIdsChange: vi.fn() };
const size = { filterId: 'size', label: 'Size', inputType: 'range', range: { min: 1, max: 500 } } as WelddataFilterDef;

const mount = (values: FilterValues = {}, excludeListIds: string[] = []) =>
  render(
    <I18nProvider initialLanguage="en">
      <FilterPanel definitions={[size]} values={values} kind="person" excludeListIds={excludeListIds} {...handlers} />
    </I18nProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe('a range', () => {
  it('fills the side that was left open, and is dropped once both are empty', () => {
    const { unmount } = mount();
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '10' } });
    expect(handlers.onChange).toHaveBeenLastCalledWith('size', ['10|500']);
    unmount();

    mount({ size: ['10|'] });
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '' } });
    expect(handlers.onChange).toHaveBeenLastCalledWith('size', []);
  });
});

describe('the panel', () => {
  it('leaves out leads of lists of the kind that is searched', async () => {
    const { unmount } = mount();
    expect(screen.queryByRole('checkbox', { name: 'Firms' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'People' }));
    expect(handlers.onExcludeListIdsChange).toHaveBeenLastCalledWith(['L1']);
    unmount();

    mount({}, ['L1']);
    await userEvent.click(screen.getByRole('checkbox', { name: 'People' }));
    expect(handlers.onExcludeListIdsChange).toHaveBeenLastCalledWith([]);
  });

  it('offers to clear only when something is set', async () => {
    const { unmount } = mount();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    unmount();
    mount({ size: ['1|10'] });
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(handlers.onClear).toHaveBeenCalledOnce();
  });

  it('switches between people and companies', async () => {
    mount();
    await userEvent.click(screen.getByRole('tab', { name: 'Companies' }));
    expect(handlers.onKindChange).toHaveBeenCalledWith('company');
  });
});
