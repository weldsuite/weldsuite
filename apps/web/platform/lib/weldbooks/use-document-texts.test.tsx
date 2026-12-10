import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { getLoadedTranslations, isLocaleLoaded } from '@weldsuite/i18n/locales';
import { useI18n } from '@/lib/i18n/provider';
import { useDocumentTexts } from './use-document-texts';

// The real hook, except where a test hands it a bundle of its own.
vi.mock('@/lib/i18n/provider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/provider')>();
  return { ...actual, useI18n: vi.fn(actual.useI18n) };
});

// Loading a locale bundle is a dynamic import; give it room when the suite runs in parallel.
const LOAD = { timeout: 10_000 };

function wrapperFor(language: 'en' | 'nl' | 'es' | 'pt') {
  return function Wrapper({ children }: Readonly<{ children: ReactNode }>) {
    return <I18nProvider initialLanguage={language}>{children}</I18nProvider>;
  };
}

describe('useDocumentTexts', () => {
  it('gives the English texts', () => {
    const { result } = renderHook(() => useDocumentTexts(), { wrapper: wrapperFor('en') });
    expect(result.current.taxCodes.saas).toBe('Software as a service');
  });

  it('gives the Dutch texts', { timeout: 30_000 }, async () => {
    const { result } = renderHook(() => useDocumentTexts(), { wrapper: wrapperFor('nl') });
    await waitFor(() => expect(isLocaleLoaded('nl')).toBe(true), LOAD);
    await waitFor(() => expect(result.current.taxCodes.saas).toBe('Software als dienst (SaaS)'), LOAD);
  });

  it('gives the Spanish texts', { timeout: 30_000 }, async () => {
    const { result } = renderHook(() => useDocumentTexts(), { wrapper: wrapperFor('es') });
    await waitFor(() => expect(isLocaleLoaded('es')).toBe(true), LOAD);
    await waitFor(() => expect(result.current.taxCodes.saas).toBe('Software como servicio'), LOAD);
  });

  // Portuguese's own modules have no US bookkeeping texts: its translation memory fills them.
  it('gives the Portuguese texts from its translation memory', { timeout: 30_000 }, async () => {
    const { result } = renderHook(() => useDocumentTexts(), { wrapper: wrapperFor('pt') });
    await waitFor(() => expect(isLocaleLoaded('pt')).toBe(true), LOAD);
    await waitFor(() => expect(result.current.taxCodes.saas).toBe('Software como serviço'), LOAD);
    expect(result.current.errors.addressRequired).not.toBe(
      getLoadedTranslations('en').weldbooksUs.salesTax.documents.errors.addressRequired
    );
  });

  it('falls back to English for a bundle without US bookkeeping texts instead of failing', () => {
    vi.mocked(useI18n).mockReturnValueOnce({ t: {} } as unknown as ReturnType<typeof useI18n>);
    const { result } = renderHook(() => useDocumentTexts());
    expect(result.current.taxCodes.saas).toBe('Software as a service');
    expect(result.current.errors.addressRequired).toMatch(/ship-to/);
  });
});
