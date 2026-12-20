import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CountrySelect } from './country-select';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    language: 'en',
    t: { settings: { generalSettings: { selectCountry: 'Select country' } } },
  }),
}));

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

// A flag that only says it was asked for: each one would start a chunk request.
vi.mock('@/components/country-flag', () => ({
  CountryFlag: ({ code }: { code: string }) => <span data-testid="flag" data-code={code} />,
}));

/** An IntersectionObserver the test drives: rows are in view only when `show` says so. */
class ControlledObserver {
  static last: ControlledObserver | null = null;
  readonly observed = new Set<Element>();

  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    ControlledObserver.last = this;
  }

  observe(element: Element) {
    this.observed.add(element);
  }

  unobserve(element: Element) {
    this.observed.delete(element);
  }

  disconnect() {
    this.observed.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  show(codes: string[]) {
    const entries = [...this.observed]
      .filter((element) => element instanceof HTMLElement && codes.includes(element.dataset.country ?? ''))
      .map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry);
    act(() => this.callback(entries, this as unknown as IntersectionObserver));
  }
}

const flagCodes = () => screen.queryAllByTestId('flag').map((flag) => flag.dataset.code);

describe('CountrySelect', () => {
  beforeEach(() => {
    ControlledObserver.last = null;
    vi.stubGlobal('IntersectionObserver', ControlledObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the chosen country’s flag on the button', () => {
    render(<CountrySelect value="NL" onChange={() => undefined} />);
    expect(flagCodes()).toEqual(['NL']);
  });

  it('loads a row’s flag only once the row comes into view', () => {
    render(<CountrySelect value="" onChange={() => undefined} />);
    fireEvent.click(screen.getByText('Select country'));

    // Every row is in the list, but none has asked for its flag yet.
    expect(screen.getByText('Netherlands')).toBeTruthy();
    expect(flagCodes()).toEqual([]);
    const observer = ControlledObserver.last;
    expect(observer).not.toBeNull();
    expect(observer?.observed.size).toBeGreaterThan(150);
    expect(observer?.options?.root).toBe(document.querySelector('[cmdk-list]'));

    observer?.show(['DE', 'NL']);
    expect(flagCodes().sort()).toEqual(['DE', 'NL']);
    // A row that has been seen is no longer watched.
    expect([...(observer?.observed ?? [])].some((row) => row instanceof HTMLElement && row.dataset.country === 'NL')).toBe(false);
  });
});
