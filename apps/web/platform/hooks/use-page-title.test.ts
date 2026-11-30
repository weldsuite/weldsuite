import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { buildPageTitle, usePageTitle } from './use-page-title';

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

  it('does not replace a title the page set itself', () => {
    document.title = 'Board A';
    renderHook(() => usePageTitle(['WeldBoard']));
    expect(document.title).toBe('Board A');
  });
});
