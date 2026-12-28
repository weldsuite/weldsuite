import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { buildPageTitle, useOwnPageTitle, usePageTitle } from './use-page-title';

describe('usePageTitle', () => {
  it('builds the title from the trail, deepest first', () => {
    expect(buildPageTitle(['WeldCRM', 'Companies', 'Acme'])).toBe('Acme · Companies · WeldCRM · WeldSuite');
    expect(buildPageTitle(['WeldSuite', 'Home'])).toBe('Home · WeldSuite');
    expect(buildPageTitle(['Billing', 'Billing'])).toBe('Billing · WeldSuite');
  });

  it('sets and clears the document title', () => {
    document.title = 'WeldSuite';
    const { unmount } = renderHook(() => usePageTitle(['WeldCRM', 'Companies']));
    expect(document.title).toBe('Companies · WeldCRM · WeldSuite');
    unmount();
    expect(document.title).toBe('WeldSuite');
  });

  it('lets a page name the tab itself, and gives it back when the page closes', () => {
    const trail = renderHook(({ labels }) => usePageTitle(labels), { initialProps: { labels: ['WeldSheets'] } });
    const sheet = renderHook(() => useOwnPageTitle('Budget 2027'));
    expect(document.title).toBe('Budget 2027');
    // The next page's trail comes in before the sheet has closed.
    trail.rerender({ labels: ['WeldCRM', 'Companies'] });
    expect(document.title).toBe('Budget 2027');
    sheet.unmount();
    expect(document.title).toBe('Companies · WeldCRM · WeldSuite');
    trail.unmount();
  });
});
