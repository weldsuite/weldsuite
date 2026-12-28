import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { getWorkspaceFormat, useWorkspaceFormat } from './workspace-format';
import { LanguageFormatSync, WorkspaceFormatSync } from './use-sync-workspace-format';

const format = vi.hoisted(() => ({
  entityLocale: 'nl-NL',
  dateLocale: 'en-NL',
  language: 'en',
  dateFormat: null as string | null,
  timeFormat: null as string | null,
}));

vi.mock('./use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ entityLocale: format.entityLocale, dateLocale: format.dateLocale }),
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ language: format.language }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useUserPreferences: () => ({ data: { dateFormat: format.dateFormat, timeFormat: format.timeFormat } }),
}));

function Reader({ onRender }: Readonly<{ onRender: (moneyLocale: string | undefined) => void }>) {
  onRender(useWorkspaceFormat().moneyLocale);
  return null;
}

afterEach(() => {
  cleanup();
  Object.assign(format, { entityLocale: 'nl-NL', dateLocale: 'en-NL', language: 'en', dateFormat: null, timeFormat: null });
});

describe('WorkspaceFormatSync', () => {
  it("publishes the legal entity's money locale, the date locale and the user's date format", () => {
    format.dateFormat = 'DD-MM-YYYY';
    format.timeFormat = '24h';
    render(<WorkspaceFormatSync />);
    expect(getWorkspaceFormat()).toEqual({ moneyLocale: 'nl-NL', dateLocale: 'en-NL', dateFormat: 'DD-MM-YYYY', timeFormat: '24h' });
  });

  it('falls back to the UI language for money when the entity has no locale', () => {
    format.entityLocale = '';
    format.language = 'nl';
    render(<WorkspaceFormatSync />);
    expect(getWorkspaceFormat().moneyLocale).toBe('nl');
  });

  it('re-renders subscribers, without remounting them, when the entity locale arrives', () => {
    format.entityLocale = '';
    const seen: Array<string | undefined> = [];
    const { rerender } = render(
      <>
        <WorkspaceFormatSync />
        <Reader onRender={(locale) => seen.push(locale)} />
      </>,
    );
    format.entityLocale = 'nl-NL';
    act(() => {
      rerender(
        <>
          <WorkspaceFormatSync />
          <Reader onRender={(locale) => seen.push(locale)} />
        </>,
      );
    });
    expect(seen.at(-1)).toBe('nl-NL');
  });
});

describe('LanguageFormatSync', () => {
  it('publishes the UI language for money and dates, without reading WeldBooks', () => {
    format.language = 'nl';
    format.entityLocale = 'de-DE';
    render(<LanguageFormatSync />);
    expect(getWorkspaceFormat()).toEqual({ moneyLocale: 'nl', dateLocale: 'nl', dateFormat: null, timeFormat: null });
  });

  it('formats a language ICU has no data for (Latin) as the locale it is configured with', () => {
    format.language = 'la';
    render(<LanguageFormatSync />);
    expect(getWorkspaceFormat()).toEqual({ moneyLocale: 'it-IT', dateLocale: 'it-IT', dateFormat: null, timeFormat: null });
  });
});
