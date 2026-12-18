import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns], getLocale: () => 'en' };
});
const breadcrumbs = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: breadcrumbs }));
// The chart wrappers come from the UI library, which has its own Recharts: stand in for them.
vi.mock('@weldsuite/ui/components/chart', () => ({
  ChartContainer: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ChartTooltip: () => null,
  ChartTooltipContent: () => null,
  ChartLegend: () => null,
  ChartLegendContent: () => null,
}));
// Frames render inline here: their own behaviour has its own test.
vi.mock('./themed-frame', () => ({
  ThemedFrame: ({ title, children }: { title: string; children: ReactNode }) => (
    <section data-testid="frame" aria-label={title}>
      {children}
    </section>
  ),
}));
vi.mock('./try-with-ai', () => ({
  TryWithAi: ({ onOpen }: { onOpen: (visual: unknown) => void }) => (
    <button
      type="button"
      onClick={() => onOpen({ type: 'stats', title: 'From the AI', items: [{ label: 'Leads', value: 7 }] })}
    >
      open from ai
    </button>
  ),
}));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
// Record cards: no live lookups or panels in the gallery, but the hooks still run.
vi.mock('@/app/weldchat/hooks/use-entity-title', () => ({
  hasEntityTitleLookup: () => true,
  useEntityTitle: () => ({ status: 'loading', title: null }),
}));
vi.mock('@/components/object-panel/use-object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
const flag = vi.hoisted(() => ({ value: undefined as boolean | undefined }));
vi.mock('@/hooks/queries/use-feature-flags-queries', () => ({ useFeatureFlagStatus: () => flag.value }));

// The app rows the lists borrow read the signed-in person, the WeldBooks entity and preferences.
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('@/hooks/use-current-entity-currency', () => ({
  useCurrentEntityCurrency: () => ({
    formatMoney: (amount: number, currency = 'EUR') => `${currency} ${amount}`,
    currency: 'EUR',
    entityCurrency: 'EUR',
    locale: 'en-US',
    entity: null,
  }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useUserPreferences: () => ({ data: undefined }) }));
vi.mock('@/lib/i18n/provider', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useI18n: () => ({ language: 'en' }),
}));

import ChatVisualsGalleryPage from './page';
import { EXAMPLES, EXAMPLE_ORDER } from './examples';
import { en } from '@weldsuite/i18n/locales/en';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

beforeEach(() => {
  flag.value = true;
  toast.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the gallery behind its flag', () => {
  it('waits for the flag, and says the page is not available when it is off', () => {
    vi.stubEnv('DEV', false);
    flag.value = undefined;
    const { rerender } = render(<ChatVisualsGalleryPage />);
    // Neither the gallery nor the refusal while the flag loads.
    expect(screen.queryByRole('navigation', { name: 'Examples' })).toBeNull();
    expect(screen.queryByText('This page is not available in your workspace.')).toBeNull();
    flag.value = false;
    rerender(<ChatVisualsGalleryPage />);
    expect(screen.getByText('This page is not available in your workspace.')).toBeTruthy();
  });

  it('opens when the flag is on, under WeldAgent in the breadcrumbs', () => {
    vi.stubEnv('DEV', false);
    render(<ChatVisualsGalleryPage />);
    expect(screen.getByRole('navigation', { name: 'Examples' })).toBeTruthy();
    expect(breadcrumbs).toHaveBeenCalledWith([{ label: 'WeldAgent', href: '/agents' }, { label: 'Chat visuals' }]);
  });
});

describe('the gallery', () => {
  it('shows the first example live and in a light and a dark frame, with no spec editor', () => {
    render(<ChatVisualsGalleryPage />);
    expect(screen.getAllByText('Open tickets per status').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('frame').map((frame) => frame.getAttribute('aria-label'))).toEqual([
      'Light 720px',
      'Dark 720px',
    ]);
    expect(screen.queryByRole('textbox', { name: 'Spec' })).toBeNull();
  });

  it('switches examples and widths', () => {
    render(<ChatVisualsGalleryPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Stat tiles' }));
    expect(screen.getAllByText('This month so far').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('radio', { name: 'All widths' }));
    expect(screen.getAllByTestId('frame')).toHaveLength(6);
    fireEvent.click(screen.getByRole('radio', { name: 'Phone' }));
    expect(screen.getAllByTestId('frame').map((frame) => frame.getAttribute('aria-label'))).toEqual([
      'Light 375px',
      'Dark 375px',
    ]);
  });

  it('shows what asking about a tile would write, with sample records that do not open', () => {
    render(<ChatVisualsGalleryPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Stat tiles' }));
    const interactive = screen.getByText('Interactive').closest('section')!;
    fireEvent.click(within(interactive).getByText('Revenue'));
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Would write in the composer: Tell me more about “Revenue”'));

    fireEvent.click(screen.getByRole('button', { name: 'Record cards' }));
    expect(within(interactive).queryAllByRole('button', { name: /Open / })).toHaveLength(0);
  });

  it.each(EXAMPLE_ORDER)('shows the %s example in every frame', (key) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider initialLanguage="en">
          <ChatVisualsGalleryPage />
        </I18nProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: en.common.ai.visuals.gallery.examples[key] }));
    fireEvent.click(screen.getByRole('radio', { name: 'All widths' }));
    const frames = screen.getAllByTestId('frame');
    expect(frames).toHaveLength(6);
    for (const frame of frames) {
      expect(frame.querySelector(`figure[data-visual-type="${EXAMPLES[key].type}"]`)).not.toBeNull();
    }
  });

  it('opens a visual the AI produced in the gallery', () => {
    render(<ChatVisualsGalleryPage />);
    // Radix tabs switch on mouse down.
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Try with AI' }), { button: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'open from ai' }));
    expect(screen.getAllByText('From the AI').length).toBeGreaterThan(0);
  });
});
