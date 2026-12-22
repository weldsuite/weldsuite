import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CoverageCity } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({ useCoverageCities: vi.fn() }));

vi.mock('@/hooks/queries/use-phone-number-registration-queries', () => ({
  useCoverageCities: mocks.useCoverageCities,
}));

import { CityPicker } from './city-picker';

const t = en.settings.phoneNumbers.newNumber.search;

const amsterdam: CoverageCity = { id: 'c1', name: 'Amsterdam', areaName: 'Noord-Holland' };
const utrecht: CoverageCity = { id: 'c2', name: 'Utrecht', areaName: null };

function answer(cities: CoverageCity[] | undefined, isFetching = false) {
  mocks.useCoverageCities.mockReturnValue({ data: cities, isFetching });
}

async function openAndType(text: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox'));
  if (text) await user.type(screen.getByPlaceholderText(t.cityPlaceholder), text);
  return user;
}

describe('CityPicker', () => {
  beforeEach(() => {
    mocks.useCoverageCities.mockReset();
    answer([]);
  });

  it('shows the placeholder and the default label without a value', () => {
    render(<CityPicker country="NL" value={null} onChange={vi.fn()} />);

    expect(screen.getByText(t.cityLabel)).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveTextContent(t.cityPlaceholder);
  });

  it('shows a given label, and the picked city with its area', () => {
    render(<CityPicker country="NL" value={amsterdam} onChange={vi.fn()} label="Billing city" invalid />);

    expect(screen.getByText('Billing city')).toBeInTheDocument();
    const trigger = screen.getByRole('combobox');
    expect(trigger).toHaveTextContent('Amsterdam (Noord-Holland)');
    expect(trigger).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows a picked city without an area by its name alone', () => {
    render(<CityPicker country="NL" value={utrecht} onChange={vi.fn()} />);

    expect(screen.getByRole('combobox')).toHaveTextContent(/^Utrecht$/);
    expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-invalid');
  });

  it('only searches while the list is open, for the typed text', async () => {
    render(<CityPicker country="NL" value={null} onChange={vi.fn()} />);
    expect(mocks.useCoverageCities).toHaveBeenLastCalledWith('NL', '', false);

    await openAndType('Ams');
    expect(mocks.useCoverageCities).toHaveBeenLastCalledWith('NL', 'Ams', true);
  });

  it('asks for more letters before a search can start', async () => {
    render(<CityPicker country="NL" value={null} onChange={vi.fn()} />);
    const user = await openAndType('');
    expect(await screen.findByText(t.cityTypeMore)).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText(t.cityPlaceholder), 'A');
    expect(screen.getByText(t.cityTypeMore)).toBeInTheDocument();
  });

  it('says it is searching while the cities load', async () => {
    answer(undefined, true);
    render(<CityPicker country="NL" value={null} onChange={vi.fn()} />);
    await openAndType('Am');

    expect(await screen.findByText(t.searching)).toBeInTheDocument();
  });

  it('says so when no city matches', async () => {
    answer([], false);
    render(<CityPicker country="NL" value={null} onChange={vi.fn()} />);
    await openAndType('Zz');

    expect(await screen.findByText(t.cityNoResults)).toBeInTheDocument();
  });

  it('lists the found cities with their area and hands over the picked one, then closes', async () => {
    answer([amsterdam, utrecht]);
    const onChange = vi.fn();
    render(<CityPicker country="NL" value={null} onChange={onChange} />);
    const user = await openAndType('Am');

    expect(await screen.findByText('Noord-Holland')).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /Amsterdam/ }));

    expect(onChange).toHaveBeenCalledWith(amsterdam);
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
  });

  it('offers any city first when the city is optional, and hands over nothing for it', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<CityPicker country="NL" value={null} onChange={onChange} anyLabel="All cities" />);
    expect(screen.getByRole('combobox')).toHaveTextContent('All cities');

    rerender(<CityPicker country="NL" value={amsterdam} onChange={onChange} anyLabel="All cities" />);
    const user = await openAndType('');
    await user.click(await screen.findByRole('option', { name: 'All cities' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('starts over when it is opened again after a choice', async () => {
    answer([amsterdam]);
    render(<CityPicker country="NL" value={null} onChange={vi.fn()} anyLabel="All cities" />);
    const user = await openAndType('Am');
    expect(screen.queryByRole('option', { name: 'All cities' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: /Amsterdam/ }));

    await user.click(screen.getByRole('combobox'));
    expect(screen.getByPlaceholderText(t.cityPlaceholder)).toHaveValue('');
    expect(screen.getByRole('option', { name: 'All cities' })).toBeInTheDocument();
  });
});
