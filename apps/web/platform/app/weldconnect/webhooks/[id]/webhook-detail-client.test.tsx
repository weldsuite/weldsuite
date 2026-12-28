import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/hooks/queries/use-automation-queries', () => ({ useDeleteWebhook: () => ({ mutateAsync: vi.fn(), isPending: false }) }));

import { WebhookDetailClient, type WebhookDetail } from './webhook-detail-client';

function show(calls: Partial<WebhookDetail>) {
  const webhook = {
    id: 'whk_1',
    name: 'Orders',
    workflowId: 'wfl_1',
    workflowName: 'New order',
    externalUrl: 'https://hooks.example.com/1',
    isEnabled: true,
    isManaged: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...calls,
  } as unknown as WebhookDetail;
  render(<WebhookDetailClient webhook={webhook} initialEvents={[]} />);
}

describe('WebhookDetailClient figures', () => {
  it('groups the thousands and colours what succeeded and failed', () => {
    show({ totalCalls: 5643, successfulCalls: 5630, failedCalls: 13 });
    expect(screen.getByText('5,643')).toBeInTheDocument();
    expect(screen.getByText('5,630')).toHaveClass('text-green-600');
    expect(screen.getByText('13')).toHaveClass('text-red-600');
  });

  it('leaves the figures uncoloured without a call', () => {
    show({});
    const zeros = screen.getAllByText('0');
    expect(zeros).toHaveLength(3);
    for (const zero of zeros) expect(zero.className).not.toMatch(/text-(green|red)-600/);
    expect(screen.getByText(en.weldconnect.webhookDetail.stats.never)).toBeInTheDocument();
  });
});
