import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { CountryFlag } from './country-flag';

const svgOf = (img: Element | null) => decodeURIComponent(img?.getAttribute('src') ?? '');

describe('CountryFlag', () => {
  it('keeps the flag\'s place while it loads, then draws it in the flag frame', async () => {
    const { container } = render(<CountryFlag code="be" />);
    expect(container.querySelector('[data-country-flag="loading"]')).toBeTruthy();
    await waitFor(() => expect(container.querySelector('[data-slot="flag"] img')).toBeTruthy());
    // The package's 3:2 artwork.
    expect(svgOf(container.querySelector('img'))).toContain('viewBox="0 0 513 342"');
    expect(container.querySelector('[data-slot="flag"]')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws a loaded flag straight away the next time', async () => {
    const first = render(<CountryFlag code="FR" />);
    await waitFor(() => expect(first.container.querySelector('img')).toBeTruthy());
    const again = render(<CountryFlag code="FR" />);
    expect(again.container.querySelector('img')).toBeTruthy();
  });

  it('names a flag shown on its own', async () => {
    const { findByText, container } = render(<CountryFlag code="NL" label="Netherlands" />);
    // `Flag` puts the name in screen-reader text and keeps the flag visible to them.
    expect((await findByText('Netherlands')).className).toContain('sr-only');
    expect(container.querySelector('[data-slot="flag"]')?.getAttribute('aria-hidden')).toBeNull();
  });

  it('leaves an empty slot for no country or a code without a flag', () => {
    for (const code of ['', 'ZZ', 'constructor']) {
      const { container, unmount } = render(<CountryFlag code={code} />);
      expect(container.querySelector('[data-country-flag="none"]')).toBeTruthy();
      expect(container.querySelector('img')).toBeNull();
      unmount();
    }
  });
});
