import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { english } from '@/lib/i18n';
import { useLanguage } from './use-language';

// Polish fails to load, as a dropped connection would; the rest loads as it does in the browser.
vi.mock('@/lib/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n')>();
  return {
    ...actual,
    loadDictionary: (locale: Parameters<typeof actual.loadDictionary>[0]) =>
      locale === 'pl' ? Promise.reject(new Error('offline')) : actual.loadDictionary(locale),
  };
});

describe('useLanguage', () => {
  it('starts in the language the server rendered', () => {
    const { result } = renderHook(() => useLanguage('en', english));
    expect(result.current.locale).toBe('en');
    expect(result.current.t).toBe(english);
    expect(result.current.pendingLocale).toBeNull();
  });

  it('keeps the text until a new language has loaded, then switches', async () => {
    const { result } = renderHook(() => useLanguage('en', english));
    act(() => result.current.choose('de'));
    expect(result.current.pendingLocale).toBe('de');
    expect(result.current.t).toBe(english);
    await waitFor(() => expect(result.current.locale).toBe('de'));
    expect(result.current.pendingLocale).toBeNull();
    expect(result.current.t.consent.title).not.toBe(english.consent.title);
  });

  it('switches at once to a language that is loaded already', () => {
    const { result } = renderHook(() => useLanguage('de', english));
    act(() => result.current.choose('en'));
    expect(result.current.locale).toBe('en');
    expect(result.current.pendingLocale).toBeNull();
  });

  it('stays in its language when the new one fails to load', async () => {
    const { result } = renderHook(() => useLanguage('en', english));
    act(() => result.current.choose('pl'));
    expect(result.current.pendingLocale).toBe('pl');
    await waitFor(() => expect(result.current.pendingLocale).toBeNull());
    expect(result.current.locale).toBe('en');
  });

  it('lets the latest choice win over an earlier one that loads later', async () => {
    const { result } = renderHook(() => useLanguage('en', english));
    act(() => result.current.choose('it'));
    act(() => result.current.choose('en'));
    expect(result.current.locale).toBe('en');
    // Italian arrives after the choice moved on: it must not take over.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(result.current.locale).toBe('en');
    expect(result.current.pendingLocale).toBeNull();
  });
});
