import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
const { idle } = vi.hoisted(() => ({ idle: () => ({ data: undefined, isLoading: false }) }));
vi.mock('@/hooks/queries/use-integration-queries', () => ({ useIntegrationConnections: idle }));
vi.mock('@/hooks/queries/use-helpdesk-integration-queries', () => ({ useChannelIntegrations: idle }));
vi.mock('@/hooks/queries/use-github-queries', () => ({ useGithubConnection: idle }));
// The connector catalog the backend serves: Odoo only on the Kubernetes editions.
const connectorCatalog = vi.hoisted(() => ({ providers: [] as string[] }));
vi.mock('@/hooks/queries/use-connector-queries', () => ({
  useConnectorCatalog: () => ({
    data: connectorCatalog.providers.length
      ? { data: connectorCatalog.providers.map((provider) => ({ provider, connectionCount: 0 })) }
      : undefined,
    isLoading: false,
  }),
}));
// The connections workflow steps use; a live Gmail one shows as connected.
const workflowRows = vi.hoisted(() => ({ rows: [] as Array<{ type: string; status: string; connectedAt: string | null }> }));
vi.mock('@/hooks/queries/use-workflow-integration-queries', () => ({
  useWorkflowIntegrations: () => ({ data: { data: workflowRows.rows }, isLoading: false }),
}));
// The EU edition's outside-EU state (ADR OPS-026): the labels read it; Global never asks.
const outsideEu = vi.hoisted(() => ({ data: undefined as OutsideEuServices | undefined, asked: 0 }));
vi.mock('@/hooks/queries/use-outside-eu-queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/queries/use-outside-eu-queries')>();
  const state = () => {
    outsideEu.asked += 1;
    return outsideEu.data;
  };
  return {
    ...actual,
    useOutsideEuServices: () => ({ data: state() }),
    useOutsideEuServiceFor: (code: string) => {
      const data = state();
      return data?.enforced ? actual.outsideEuServiceFor(data, code) : null;
    },
  };
});

import type { OutsideEuServices } from '@weldsuite/app-api-client/schemas/outside-eu-services';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { IntegrationsSection } from './integrations-section';

const CONNECTORS = ['WooCommerce', 'Shopify', 'Moneybird', 'Picqer'];
const WORKFLOW_PROVIDERS = ['Gmail', 'Google Sheets'];
const ALL = ['Attio', 'Salesforce', 'HubSpot', 'Discord', 'Slack', 'MCP Servers', 'Google Calendar', 'GitHub', ...CONNECTORS, 'Odoo', ...WORKFLOW_PROVIDERS];

function shown(): string[] {
  return ALL.filter((name) => screen.queryByText(name, { selector: 'span' }) !== null);
}

afterEach(() => {
  setRuntimeConfig(null);
  outsideEu.data = undefined;
  outsideEu.asked = 0;
  connectorCatalog.providers = [];
  workflowRows.rows = [];
});

describe('IntegrationsSection', () => {
  it('lists the connectors and workflow providers on a Kubernetes edition without integration-sync', () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'connect'], unavailableFeatures: ['integration-sync'] });
    render(<IntegrationsSection />);
    expect(shown()).toEqual(['Slack', 'Google Calendar', 'GitHub', ...CONNECTORS, ...WORKFLOW_PROVIDERS]);
  });

  it('lists them whether or not WeldConnect is served: integrations are core platform', () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core'], unavailableFeatures: ['integration-sync'] });
    render(<IntegrationsSection />);
    expect(shown()).toEqual(['Slack', 'Google Calendar', 'GitHub', ...CONNECTORS, ...WORKFLOW_PROVIDERS]);
  });

  it('adds Odoo where the connector catalog offers it', () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'connect'], unavailableFeatures: ['integration-sync'] });
    connectorCatalog.providers = ['woocommerce', 'shopify', 'moneybird', 'picqer', 'odoo'];
    render(<IntegrationsSection />);
    expect(shown()).toContain('Odoo');
  });

  it('marks a workflow provider connected only while its connection is live', () => {
    workflowRows.rows = [
      { type: 'gmail', status: 'connected', connectedAt: '2026-11-20T10:00:00Z' },
      { type: 'google_sheets', status: 'disconnected', connectedAt: '2026-11-19T10:00:00Z' },
    ];
    render(<IntegrationsSection />);
    const card = (name: string) => screen.getByText(name, { selector: 'span' }).closest('button');
    expect(card('Gmail')).toHaveTextContent('Connected');
    expect(card('Google Sheets')).not.toHaveTextContent('Connected');
  });

  it('marks GitHub connected by its workflow connection where the edition lacks integration-sync', () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'connect'], unavailableFeatures: ['integration-sync'] });
    const card = () => screen.getByText('GitHub', { selector: 'span' }).closest('button');
    const { unmount } = render(<IntegrationsSection />);
    expect(card()).not.toHaveTextContent('Connected');
    unmount();
    workflowRows.rows = [{ type: 'github', status: 'connected', connectedAt: '2026-11-20T10:00:00Z' }];
    render(<IntegrationsSection />);
    expect(card()).toHaveTextContent('Connected');
  });

  it('adds HubSpot where WeldCRM is served and the install has its app', () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'crm'], unavailableFeatures: ['integration-sync'] });
    render(<IntegrationsSection />);
    expect(shown()).toContain('HubSpot');
    expect(shown()).not.toContain('Attio');
  });

  it('adds MCP servers where WeldAgent is served', () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'connect', 'agent'], unavailableFeatures: ['integration-sync'] });
    render(<IntegrationsSection />);
    expect(shown()).toEqual(['Slack', 'MCP Servers', 'Google Calendar', 'GitHub', ...CONNECTORS, ...WORKFLOW_PROVIDERS]);
  });

  it('narrows the list as you search, and says when nothing matches', () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'connect'], unavailableFeatures: ['integration-sync'] });
    render(<IntegrationsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Search integrations' }));
    const search = screen.getByRole('textbox', { name: 'Search integrations' });

    fireEvent.change(search, { target: { value: 'google' } });
    expect(shown()).toEqual(['Google Calendar', 'Google Sheets']);

    fireEvent.change(search, { target: { value: 'xyzzy' } });
    expect(shown()).toEqual([]);
    expect(screen.getByText('No integrations match')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(shown()).toEqual(['Slack', 'Google Calendar', 'GitHub', ...CONNECTORS, ...WORKFLOW_PROVIDERS]);
  });

  it('labels a connector outside the EU on the EU edition', () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'connect'], unavailableFeatures: ['integration-sync'] });
    outsideEu.data = {
      enforced: true,
      canManage: true,
      settingsPath: '/settings/outside-eu',
      integrations: { shopify: 'shopify' },
      services: [
        {
          id: 'shopify',
          name: 'Shopify',
          company: 'Shopify Inc.',
          country: 'CA',
          data: 'Products, stock levels, orders and customers',
          account: 'workspace',
          uses: [{ module: 'connect', key: 'connect-shopify', label: 'The Shopify connector' }],
          enabled: false,
        },
      ],
    };
    render(<IntegrationsSection />);
    expect(screen.getByTestId('outside-eu-badge-shopify')).toHaveTextContent('Leaves the EU');
    // Moneybird, Picqer and WooCommerce are not outside the EU.
    expect(screen.getAllByText('Leaves the EU')).toHaveLength(1);
    // Switched off is said on the integration's own page, not over the list or on its card.
    expect(screen.queryByTestId('outside-eu-notice')).toBeNull();
    expect(screen.queryByTestId('outside-eu-off-shopify')).toBeNull();
  });

  it("loads the brand logos from Iconify's path form: its colon form answers 404 now", () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'connect'], unavailableFeatures: ['integration-sync'] });
    render(<IntegrationsSection />);
    expect(screen.getByAltText('Google Calendar')).toHaveAttribute('src', 'https://api.iconify.design/logos/google-calendar.svg');
    const iconify = screen
      .getAllByRole('img')
      .map((img) => img.getAttribute('src') ?? '')
      .filter((src) => src.startsWith('https://api.iconify.design/'));
    expect(iconify.length).toBeGreaterThan(0);
    for (const src of iconify) expect(src).toMatch(/^https:\/\/api\.iconify\.design\/logos\/[\w-]+\.svg$/);
  });
});
