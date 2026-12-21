import { useId, useMemo, useState, type FormEvent } from 'react';
import { CreditCard, FileText, Globe, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@weldsuite/ui/components/field';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { PasswordInput } from '@weldsuite/ui/components/password-input';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { usePermissions } from '@weldsuite/permissions/react';
import { IntegrationDetailLayout } from '@/components/settings';
import { useI18n } from '@/lib/i18n/provider';
import {
  useConnectConnector,
  useConnectorCatalog,
  useDisconnectConnector,
  type ConnectorConnection,
} from '@/hooks/queries/use-connector-queries';
import { connectErrorMessage } from '@/app/settings/integrations/connect-error';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

/** The connector's provider code (`rust/catalogs/connectors.json`). */
const PROVIDER = 'square';

type SquareEnvironment = 'production' | 'sandbox';

/** Newest connection first: the one installed apps use (`/v1/square`). */
function byConnectedAt(a: ConnectorConnection, b: ConnectorConnection): number {
  return (b.connectedAt ?? '').localeCompare(a.connectedAt ?? '');
}

/**
 * Settings → Integrations → Square (ADR INT-015). A workspace pastes a Square
 * access token; WeldSuite stores it encrypted and installed apps with the
 * `square:read`/`square:write` scopes (WeldCoach) read payments and customers
 * through `/v1/square`, never seeing the token. Nothing syncs on a timer.
 */
export default function SquareSettingsPage() {
  const { t, format } = useI18n();
  const ts = t.settings.integrations.square;
  const tc = t.settings.integrations.connectors;
  const { canAny, isLoading: permissionsLoading } = usePermissions();
  const canConnect = canAny('integrations:create', 'weldconnect:integrations:create');
  const canManage = canAny('integrations:update', 'weldconnect:integrations:update');

  const { data, isLoading } = useConnectorCatalog();
  const connect = useConnectConnector();
  const disconnect = useDisconnectConnector();
  const [token, setToken] = useState('');
  const [environment, setEnvironment] = useState<SquareEnvironment>('production');
  const [replacing, setReplacing] = useState(false);
  const [pendingDisconnect, setPendingDisconnect] = useState<ConnectorConnection | null>(null);
  const formId = useId();
  const tokenId = `${formId}-token`;
  const tokenHintId = `${formId}-token-hint`;
  const headingId = `${formId}-heading`;

  const connector = useMemo(
    () => (data?.data ?? []).find((entry) => entry.provider === PROVIDER) ?? null,
    [data],
  );
  const connections = useMemo(
    () => [...(connector?.connections ?? [])].sort(byConnectedAt),
    [connector],
  );

  if (isLoading || permissionsLoading) {
    return <IntegrationDetailSkeleton />;
  }

  // The backend's catalog leaves out what this edition doesn't run.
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

  const connected = connections.length > 0;
  const showForm = canConnect && (!connected || replacing);
  // Only the account in use (the newest) matters: an older one Square refused
  // stays listed after a token for another seller replaced it.
  const needsToken = connections[0]?.status === 'auth_error';

  const handleConnect = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const accessToken = token.trim();
    if (!accessToken) return;
    connect.mutate(
      { provider: PROVIDER, credentials: { accessToken, environment }, enabledSyncs: [] },
      {
        onSuccess: () => {
          toast.success(ts.connected);
          setToken('');
          setReplacing(false);
        },
        onError: (err) => toast.error(connectErrorMessage(err, ts.connectFailed)),
      },
    );
  };

  const handleDisconnect = () => {
    if (!pendingDisconnect) return;
    disconnect.mutate(pendingDisconnect.id, {
      onSuccess: () => {
        toast.success(ts.disconnected);
        setPendingDisconnect(null);
      },
      onError: () => toast.error(ts.disconnectFailed),
    });
  };

  return (
    <>
      <IntegrationDetailLayout
        name={ts.title}
        outsideEuCode={PROVIDER}
        description={ts.description}
        category={t.settings.integrations.list.categories.payments}
        categoryIcon={CreditCard}
        icon={
          <img
            src="https://icons.duckduckgo.com/ip3/squareup.com.ico"
            alt={ts.title}
            className="h-7 w-7 rounded-[4px]"
          />
        }
        connected={connected}
        canManage={false}
        provider={ts.title}
        overview={ts.overview}
        resources={[
          {
            label: t.settings.integrations.documentation,
            href: 'https://developer.squareup.com/docs/build-basics/access-tokens',
            icon: FileText,
          },
          { label: t.settings.integrations.website, href: 'https://squareup.com', icon: Globe },
        ]}
      >
        <div className="space-y-6">
          <div className="space-y-2">
            <h2 id={headingId} className="text-xl font-semibold">
              {ts.accountTitle}
            </h2>
            <p className="text-muted-foreground text-sm">{ts.appsNote}</p>
          </div>

          {needsToken ? <InfoBanner variant="danger">{ts.authError}</InfoBanner> : null}

          {connected ? (
            <ul className="space-y-2">
              {connections.map((connection, index) => (
                <li
                  key={connection.id}
                  className="flex items-center justify-between gap-3 rounded-lg border px-3 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-medium">
                        {connection.displayName || connection.externalAccountId || connection.label}
                      </p>
                      <Badge variant="outline" className="text-xs">
                        {tc.status[connection.status] ?? connection.status}
                      </Badge>
                      {connections.length > 1 && index === 0 ? (
                        <Badge variant="secondary" className="text-xs">
                          {ts.inUse}
                        </Badge>
                      ) : null}
                    </div>
                    {connection.externalAccountId ? (
                      <p className="text-muted-foreground truncate text-xs">
                        {format(ts.sellerId, { id: connection.externalAccountId })}
                      </p>
                    ) : null}
                  </div>
                  {canManage ? (
                    <Button size="sm" variant="outline" onClick={() => setPendingDisconnect(connection)}>
                      {tc.disconnect}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">{ts.notConnected}</p>
          )}

          {canConnect && connected && !replacing ? (
            <Button variant="outline" onClick={() => setReplacing(true)}>
              {ts.replaceToken}
            </Button>
          ) : null}

          {canConnect ? null : <p className="text-muted-foreground text-sm">{ts.noPermission}</p>}

          {showForm ? (
            <form onSubmit={handleConnect} aria-labelledby={headingId} className="max-w-xl rounded-lg border p-4">
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor={tokenId}>{ts.tokenLabel}</FieldLabel>
                  <PasswordInput
                    id={tokenId}
                    name="accessToken"
                    required
                    maxLength={2048}
                    // A seller's API token, not this person's sign-in: nothing for a password manager to save.
                    autoComplete="off"
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    aria-describedby={tokenHintId}
                    disabled={connect.isPending}
                    showLabel={ts.showToken}
                    hideLabel={ts.hideToken}
                  />
                  <FieldDescription id={tokenHintId}>{ts.tokenHint}</FieldDescription>
                </Field>

                <FieldSet>
                  <FieldLegend variant="label">{ts.environmentLabel}</FieldLegend>
                  <RadioGroup
                    name="environment"
                    value={environment}
                    onValueChange={(value) => setEnvironment(value as SquareEnvironment)}
                    disabled={connect.isPending}
                  >
                    <Field orientation="horizontal">
                      <RadioGroupItem value="production" id={`${formId}-production`} />
                      <FieldContent>
                        <FieldLabel htmlFor={`${formId}-production`}>{ts.production}</FieldLabel>
                        <FieldDescription>{ts.productionHint}</FieldDescription>
                      </FieldContent>
                    </Field>
                    <Field orientation="horizontal">
                      <RadioGroupItem value="sandbox" id={`${formId}-sandbox`} />
                      <FieldContent>
                        <FieldLabel htmlFor={`${formId}-sandbox`}>{ts.sandbox}</FieldLabel>
                        <FieldDescription>{ts.sandboxHint}</FieldDescription>
                      </FieldContent>
                    </Field>
                  </RadioGroup>
                </FieldSet>

                <div className="flex items-center gap-2">
                  <Button type="submit" disabled={connect.isPending}>
                    {connect.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                    {connect.isPending ? ts.connecting : ts.connect}
                  </Button>
                  {replacing ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setReplacing(false);
                        setToken('');
                      }}
                      disabled={connect.isPending}
                    >
                      {ts.cancel}
                    </Button>
                  ) : null}
                </div>
              </FieldGroup>
            </form>
          ) : null}
        </div>
      </IntegrationDetailLayout>

      <ConfirmDialog
        open={Boolean(pendingDisconnect)}
        onOpenChange={(open) => !open && setPendingDisconnect(null)}
        title={ts.disconnectTitle}
        description={ts.disconnectDescription}
        confirmLabel={tc.disconnect}
        variant="destructive"
        loading={disconnect.isPending}
        onConfirm={handleDisconnect}
      />
    </>
  );
}
