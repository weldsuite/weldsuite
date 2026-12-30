import { useEffect, useMemo, useState } from 'react';
import { useOutsideEuSwitchedOff } from '@/hooks/queries/use-outside-eu-queries';
import { useQueryClient } from '@tanstack/react-query';
import { Globe, FileText, Plus, Settings, Store } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { IntegrationDetailLayout } from '@/components/settings';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { usePermissions } from '@weldsuite/permissions/react';
import {
  useConnectorCatalog,
  useDisconnectConnector,
  type ConnectorCatalogEntry,
  type ConnectorConnection,
} from '@/hooks/queries/use-connector-queries';
import { ConnectDialog, ConnectionDetails, consumeWooCommerceAuthReturn } from './connect-dialog';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

function BrandLogo({ slug, alt }: Readonly<{ slug: string; alt: string }>) {
  return (
    <img
      src={`https://api.iconify.design/logos/${slug}.svg`}
      alt={alt}
      className="h-7 w-7"
      loading="lazy"
    />
  );
}

/** The connectors in the connector catalog (`/api/connectors/catalog`), each with its Settings page. */
export const CONNECTOR_PROVIDERS = ['woocommerce', 'shopify', 'bol', 'moneybird', 'exact', 'picqer', 'odoo'] as const;
export type ConnectorProvider = (typeof CONNECTOR_PROVIDERS)[number];

export function isConnectorProvider(value: string): value is ConnectorProvider {
  return (CONNECTOR_PROVIDERS as readonly string[]).includes(value);
}

const PROVIDER_CATEGORY = {
  woocommerce: 'ecommerce',
  shopify: 'ecommerce',
  bol: 'ecommerce',
  moneybird: 'accounting',
  exact: 'accounting',
  picqer: 'warehouse',
  odoo: 'erp',
} as const satisfies Record<ConnectorProvider, string>;

const PROVIDER_DOCS_HREF: Record<ConnectorProvider, string> = {
  woocommerce:
    'https://developer.woocommerce.com/docs/apis/rest-api/authentication/#auto-generating-api-keys-using-our-application-authentication-endpoint',
  shopify:
    'https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/generate-app-access-tokens-admin',
  bol: 'https://api.bol.com/retailer/public/Retailer-API/authentication.html',
  picqer: 'https://picqer.com/en/api',
  moneybird: 'https://developer.moneybird.com/authentication/',
  exact: 'https://support.exactonline.com/community/s/knowledge-base',
  odoo: 'https://www.odoo.com/documentation/latest/developer/reference/external_api.html',
};

const PROVIDER_WEBSITE_HREF: Record<ConnectorProvider, string> = {
  woocommerce: 'https://woocommerce.com',
  shopify: 'https://www.shopify.com',
  bol: 'https://www.bol.com',
  picqer: 'https://picqer.com',
  moneybird: 'https://www.moneybird.com',
  exact: 'https://www.exact.com',
  odoo: 'https://www.odoo.com',
};

function ProviderIcon({ provider, alt }: Readonly<{ provider: ConnectorProvider; alt: string }>) {
  if (provider === 'moneybird' || provider === 'exact' || provider === 'picqer' || provider === 'odoo') {
    return (
      <img
        src={`https://icons.duckduckgo.com/ip3/${provider}.com.ico`}
        alt={alt}
        className="h-7 w-7 rounded-[4px]"
      />
    );
  }
  // No bol asset to use: a neutral store icon.
  if (provider === 'bol') {
    return <Store className="h-7 w-7 text-muted-foreground" role="img" aria-label={alt} />;
  }
  return <BrandLogo slug={provider === 'woocommerce' ? 'woocommerce-icon' : 'shopify'} alt={alt} />;
}

export function EcommerceConnectorSettingsPage({
  provider,
}: Readonly<{
  provider: ConnectorProvider;
}>) {
  const { t, format } = useI18n();
  const copy = t.settings.integrations[provider];
  const tc = t.settings.integrations.connectors;
  // bol is polled and has accounts, not stores with webhooks.
  const bol = provider === 'bol' ? t.settings.integrations.bol : null;
  // Exact Online is polled too.
  const polled = bol ?? (provider === 'exact' ? t.settings.integrations.exact : null);
  // The others are bookkeeping, warehouse and ERP programs: no stores.
  const isStore = provider === 'woocommerce' || provider === 'shopify';
  const hint = polled?.pollHint ?? tc.webhookHint;
  const addLabel = isStore ? tc.addStore : tc.addAccount;
  const emptyText = bol?.noAccounts ?? (isStore ? tc.noStores : tc.noAccounts);
  const { canAny, isLoading: permissionsLoading } = usePermissions();
  const canConnect = canAny('integrations:create', 'weldconnect:integrations:create');
  const canManage = canAny('integrations:update', 'weldconnect:integrations:update');

  const switchedOff = useOutsideEuSwitchedOff(provider);

  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch } = useConnectorCatalog();
  const disconnect = useDisconnectConnector();
  const [pendingConnect, setPendingConnect] = useState<ConnectorCatalogEntry | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [pendingDisconnect, setPendingDisconnect] = useState<ConnectorConnection | null>(null);

  const connector = useMemo(
    () => (data?.data ?? []).find((entry) => entry.provider === provider) ?? null,
    [data, provider],
  );
  const connections = connector?.connections ?? [];

  useEffect(() => {
    consumeWooCommerceAuthReturn(
      { authReturned: tc.authReturned, authDenied: tc.authDenied },
      () => {
        void queryClient.invalidateQueries({ queryKey: ['connectors'] });
      },
    );
  }, [queryClient, tc.authReturned, tc.authDenied]);

  const handleDisconnect = () => {
    if (!pendingDisconnect) return;
    disconnect.mutate(pendingDisconnect.id, {
      onSuccess: () => {
        toast.success(tc.disconnected);
        setPendingDisconnect(null);
        setDetailId(null);
      },
      onError: () => toast.error(tc.disconnectFailed),
    });
  };

  if (isLoading || permissionsLoading) {
    return <IntegrationDetailSkeleton />;
  }

  if (isError && !data) {
    return (
      <div className="mx-auto w-full max-w-4xl p-6">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  // The backend's catalog leaves out what this edition doesn't run (Odoo on Global).
  if (!connector) {
    return (
      <div className="mx-auto w-full max-w-4xl p-6">
        <EmptyState
          title={t.settings.integrations.list.noneOfferedTitle}
          description={t.settings.integrations.list.noneOfferedDescription}
        />
      </div>
    );
  }

  const category = t.settings.integrations.list.categories[PROVIDER_CATEGORY[provider]];
  const docsHref = PROVIDER_DOCS_HREF[provider];
  const websiteHref = PROVIDER_WEBSITE_HREF[provider];

  return (
    <>
      <IntegrationDetailLayout
        name={copy.title}
        outsideEuCode={provider}
        description={copy.description}
        category={category}
        icon={<ProviderIcon provider={provider} alt={copy.title} />}
        connected={connections.length > 0}
        canManage={false}
        overview={copy.overview}
        resources={[
          {
            label: t.settings.integrations.documentation,
            href: docsHref,
            icon: FileText,
          },
          {
            label: t.settings.integrations.website,
            href: websiteHref,
            icon: Globe,
          },
        ]}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">{tc.title}</h2>
            {canConnect ? (
              <Button size="sm" disabled={switchedOff} onClick={() => setPendingConnect(connector)}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {connections.length > 0 ? addLabel : tc.connect}
              </Button>
            ) : null}
          </div>
          <p className="text-muted-foreground text-sm">{hint}</p>

          {connections.length === 0 ? (
            <p className="text-muted-foreground text-sm">{emptyText}</p>
          ) : (
            <ul className="space-y-2">
              {connections.map((connection) => (
                <li key={connection.id} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-medium">
                        {connection.displayName || connection.externalAccountId || connection.label}
                      </p>
                      <Badge variant="outline" className="text-xs">
                        {tc.status[connection.status] ?? connection.status}
                      </Badge>
                    </div>
                    {connection.externalAccountId ? (
                      <p className="text-muted-foreground truncate text-xs">{connection.externalAccountId}</p>
                    ) : null}
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setDetailId(connection.id)}>
                    <Settings className="mr-1.5 h-3.5 w-3.5" />
                    {tc.viewDetails}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </IntegrationDetailLayout>

      <ConnectDialog connector={pendingConnect} onOpenChange={(open) => !open && setPendingConnect(null)} />
      <ConnectionDetails
        connectionId={detailId}
        onOpenChange={(open) => !open && setDetailId(null)}
        onDisconnect={setPendingDisconnect}
        canManage={canManage}
      />
      <ConfirmDialog
        open={Boolean(pendingDisconnect)}
        onOpenChange={(open) => !open && setPendingDisconnect(null)}
        title={format(tc.disconnectTitle, { name: pendingDisconnect?.displayName || pendingDisconnect?.label || '' })}
        description={bol?.disconnectDescription ?? tc.disconnectDescription}
        confirmLabel={tc.disconnect}
        variant="destructive"
        loading={disconnect.isPending}
        onConfirm={handleDisconnect}
      />
    </>
  );
}
