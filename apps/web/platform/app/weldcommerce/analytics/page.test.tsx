import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ replace: vi.fn(), inputs: [] as unknown[] }));

vi.mock('@/lib/i18n/provider', async () => (await import('../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({
  Link: (await import('../test/setup')).LinkStub,
  useRouter: () => ({ replace: env.replace }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/components/app-assistant/composer', () => ({ AssistantComposer: () => null }));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({
  isCommerceAiAvailable: () => true,
  useCommerceAnswer: (input: unknown) => {
    env.inputs.push(input);
    return {
      data: {
        analysis: 'last_week',
        finding: 'lower',
        params: { difference: -120, currency: 'EUR' },
        chart: null,
        figures: [],
        rows: [],
        explanation: 'Fewer orders on Monday.',
        next: ['margins'],
      },
      isError: false,
      isFetching: false,
    };
  },
}));

import CommerceAnalyticsPage from './page';

describe('WeldCommerce analytics as a question', () => {
  it('answers how last week was and offers other questions', async () => {
    render(<CommerceAnalyticsPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/lower than the week before/);
    expect(screen.getByRole('link', { name: 'All figures' })).toHaveAttribute('href', '/weldcommerce/figures');
    expect(env.inputs.at(-1)).toMatchObject({ analysis: 'last_week' });
    await userEvent.click(screen.getByRole('button', { name: 'What do I keep on each product?' }));
    expect(env.replace).toHaveBeenCalledWith('/weldcommerce/analytics?ask=margins');
  });
});
