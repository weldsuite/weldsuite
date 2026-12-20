import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { ActiveFilter, FilterConfig } from '@/components/entity-list';

const ts = en.settings.webhooks;

const m = vi.hoisted(() => ({
  webhooks: [] as unknown[],
  isLoading: false,
  configs: [] as FilterConfig[],
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: strings } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: strings, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (path: string) => path }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const mutation = { mutateAsync: vi.fn(), isPending: false };
vi.mock('@/hooks/queries/use-external-webhook-queries', () => ({
  useExternalWebhookEvents: () => ({
    data: { data: [{ event: 'ticket.created', entity: 'ticket', action: 'created' }, { event: 'deal.won', entity: 'deal', action: 'won' }] },
  }),
  useExternalWebhooks: () => ({ data: { data: m.webhooks }, isLoading: m.isLoading }),
  useExternalWebhookDeliveries: () => ({ data: undefined, isLoading: false }),
  useCreateExternalWebhook: () => mutation,
  useUpdateExternalWebhook: () => mutation,
  useDeleteExternalWebhook: () => mutation,
  useRotateExternalWebhookSecret: () => mutation,
  useSendTestWebhook: () => mutation,
}));

// The Filter menu, reduced to buttons that set one filter each.
const FILTERS: Record<string, ActiveFilter[]> = {
  'status is paused': [{ id: '1', field: 'status', operator: 'is', value: 'paused' }],
  'status is not paused': [{ id: '1', field: 'status', operator: 'is not', value: 'paused' }],
  'event is deal.won': [{ id: '1', field: 'event', operator: 'is', value: 'deal.won' }],
  'unknown field': [{ id: '1', field: 'other', operator: 'is', value: 'x' }],
  'empty filter': [{ id: '1', field: 'status', operator: 'is', value: '' }],
};
vi.mock('@/components/entity-list', () => ({
  FilterPills: ({ filterConfigs, onFiltersChange }: { filterConfigs: FilterConfig[]; onFiltersChange: (f: ActiveFilter[]) => void }) => {
    m.configs = filterConfigs;
    return (
      <div>
        {Object.entries(FILTERS).map(([name, filters]) => (
          <button key={name} type="button" onClick={() => onFiltersChange(filters)}>
            {name}
          </button>
        ))}
      </div>
    );
  },
}));

import { ExternalWebhooksSection } from './external-webhooks-section';

const webhook = (over: Record<string, unknown>) => ({
  id: 'wh',
  name: 'Hook',
  description: null,
  url: 'https://example.com/hook',
  events: ['ticket.created'],
  status: 'active',
  lastDeliveredAt: null,
  ...over,
});

beforeEach(() => {
  m.isLoading = false;
  m.webhooks = [
    webhook({ id: 'a', name: 'Tickets to Slack', description: 'Posts new tickets', url: 'https://hooks.slack.test/a' }),
    webhook({ id: 'b', name: 'Won deals', events: ['deal.won', 'crm.legacy_event'], status: 'paused', lastDeliveredAt: '2020-01-02T10:00:00Z' }),
  ];
});

const names = () => ['Tickets to Slack', 'Won deals'].filter((name) => screen.queryByText(name));

describe('ExternalWebhooksSection', () => {
  it('lists the webhooks with their status and last delivery', () => {
    render(<ExternalWebhooksSection />);
    expect(names()).toEqual(['Tickets to Slack', 'Won deals']);
    expect(screen.getByText(ts.status.paused)).toBeInTheDocument();
    expect(screen.getByText(ts.never)).toBeInTheDocument();
  });

  it('offers every status, and every event in name order, including one only a webhook still lists', () => {
    render(<ExternalWebhooksSection />);
    expect(m.configs.map((c) => c.field)).toEqual(['status', 'event']);
    expect(m.configs[0].options?.map((o) => o.value)).toEqual(['active', 'paused', 'disabled']);
    expect(m.configs[1].options?.map((o) => o.value)).toEqual(['crm.legacy_event', 'deal.won', 'ticket.created']);
  });

  it('narrows the list by status, by event, or leaves it alone for a filter it does not know', async () => {
    render(<ExternalWebhooksSection />);
    await userEvent.click(screen.getByRole('button', { name: 'status is paused' }));
    expect(names()).toEqual(['Won deals']);
    await userEvent.click(screen.getByRole('button', { name: 'status is not paused' }));
    expect(names()).toEqual(['Tickets to Slack']);
    await userEvent.click(screen.getByRole('button', { name: 'event is deal.won' }));
    expect(names()).toEqual(['Won deals']);
    await userEvent.click(screen.getByRole('button', { name: 'unknown field' }));
    expect(names()).toEqual(['Tickets to Slack', 'Won deals']);
    await userEvent.click(screen.getByRole('button', { name: 'empty filter' }));
    expect(names()).toEqual(['Tickets to Slack', 'Won deals']);
  });

  it('searches name, description and address, and offers to clear a search that finds nothing', async () => {
    render(<ExternalWebhooksSection />);
    await userEvent.click(screen.getByRole('button', { name: ts.searchPlaceholder }));
    await userEvent.type(screen.getByPlaceholderText(ts.searchPlaceholder), 'slack');
    expect(names()).toEqual(['Tickets to Slack']);

    await userEvent.type(screen.getByPlaceholderText(ts.searchPlaceholder), ' nothing here');
    expect(screen.getByText(ts.noMatchTitle)).toBeInTheDocument();
    expect(screen.getByText(ts.noMatchDescription)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: ts.clearFilters }));
    expect(names()).toEqual(['Tickets to Slack', 'Won deals']);
  });

  it('says there are no webhooks yet, without a way to clear filters', () => {
    m.webhooks = [];
    render(<ExternalWebhooksSection />);
    expect(screen.getByText(ts.empty)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ts.clearFilters })).toBeNull();
  });

  it('opens the create dialog with the event picker', async () => {
    render(<ExternalWebhooksSection />);
    await userEvent.click(screen.getByRole('button', { name: ts.create }));
    expect(await screen.findByRole('dialog', { name: ts.createDialog.title })).toBeInTheDocument();
    await userEvent.click(screen.getByText('deal.won'));
    expect(screen.getAllByRole('checkbox').some((c) => c.getAttribute('aria-checked') === 'true')).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: ts.createDialog.cancel }));
  });
});
