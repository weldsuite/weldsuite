import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  EllipsisVertical,
  Link2Off,
  Loader2,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { Switch } from '@weldsuite/ui/components/switch';
import { Label } from '@weldsuite/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@weldsuite/ui/components/sheet';
import {
  BOL_CUTOFF_HOURS,
  BOL_DELIVERY_CODES,
  type BolConnectionSettings,
  type BolCutoffHour,
  type BolDeliveryCode,
} from '@weldsuite/app-api-client/schemas/product-marketplaces';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { isFeatureAvailable } from '@/lib/edition';
import { useWorkspaceId } from '@/contexts/workspace-context';
import { accountingEntitiesQueryKey } from '@/hooks/use-current-entity-currency';
import { weldbooksApi } from '@/lib/api/weldbooks-client';
import {
  useConnectorConnection,
  useConnectorRecords,
  useConnectorSyncRuns,
  useSetConnectorPaused,
  useTriggerConnectorSync,
  useRepairLiveUpdates,
  useUpdateConnector,
  type ConnectorConnection,
  type ConnectorSyncDef,
  type ConnectorSyncedRecord,
  type ConnectorSyncRun,
} from '@/hooks/queries/use-connector-queries';
import { ConnectorFieldMappingEditor } from './connector-field-mapping-editor';
import { MoneybirdPushSettingsPanel } from './moneybird-push-settings';

type SyncDirection = 'inbound' | 'outbound' | 'bidirectional';

/** Moneybird objects that can be sent from WeldBooks (ADR INT-013). */
const MONEYBIRD_SENDABLE_KEYS = new Set(['contacts', 'products', 'invoices', 'bills']);
/** Moneybird objects that only ever sync inbound: bank data comes from the bank feed. */
const MONEYBIRD_INBOUND_ONLY_KEYS = new Set(['bankAccounts', 'bankTransactions']);

const STATUS_CLASSES: Record<string, string> = {
  active: 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-300 border-green-200 dark:border-green-800',
  pending: 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  auth_error: 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300 border-red-200 dark:border-red-800',
  sync_error: 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300 border-red-200 dark:border-red-800',
  paused: 'bg-muted text-muted-foreground border-border',
  success: 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-300 border-green-200 dark:border-green-800',
  error: 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300 border-red-200 dark:border-red-800',
  partial: 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  running: 'bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-300 border-blue-200 dark:border-blue-800',
};

function settingEnabled(enabledSyncs: string[], sync: ConnectorSyncDef): boolean {
  return enabledSyncs.includes(sync.settingKey) || enabledSyncs.includes(sync.syncName);
}

function relativeTime(value: string | null | undefined, language: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const deltaSec = Math.round((date.getTime() - Date.now()) / 1000);
  const abs = Math.abs(deltaSec);
  const rtf = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  if (abs < 60) return rtf.format(deltaSec, 'second');
  const minutes = Math.round(deltaSec / 60);
  if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return rtf.format(hours, 'hour');
  return rtf.format(Math.round(hours / 24), 'day');
}

type RecordTypeKey =
  | 'contacts'
  | 'invoices'
  | 'products'
  | 'bills'
  | 'receipts'
  | 'orders'
  | 'customers'
  | 'bankAccounts'
  | 'bankTransactions';

function recordTypeKey(record: ConnectorSyncedRecord): RecordTypeKey {
  const external = record.externalEntityType;
  if (external.includes('financial_mutation') || record.internalEntityType === 'bank_transaction') {
    return 'bankTransactions';
  }
  if (external.includes('financial_account') || record.internalEntityType === 'bank_account') {
    return 'bankAccounts';
  }
  if (external.includes('receipt')) return 'receipts';
  if (external.includes('invoice') && (external.includes('purchase') || external.includes('bill'))) return 'bills';
  if (external.includes('sales_invoice') || external.includes('invoice')) return 'invoices';
  if (external.includes('product')) return 'products';
  if (external.includes('order')) return 'orders';
  if (external.includes('customer')) return 'customers';
  if (external.includes('contact') || record.internalEntityType === 'party' || record.internalEntityType === 'person') {
    return 'contacts';
  }
  if (record.internalEntityType === 'bill') return 'bills';
  if (record.internalEntityType === 'invoice') return 'invoices';
  if (record.internalEntityType === 'product') return 'products';
  if (record.internalEntityType === 'order') return 'orders';
  return 'contacts';
}

function runLabel(run: ConnectorSyncRun, connection: ConnectorConnection, t: ReturnType<typeof useI18n>['t']): string {
  const tc = t.settings.integrations.connectors;
  if (run.syncName.includes('receipt')) return tc.types.receipts;
  const sync = connection.syncs.find((item) => item.syncName === run.syncName || item.model === run.model);
  if (sync) {
    return (tc.settings as Record<string, string>)[sync.settingKey] ?? sync.settingKey;
  }
  return run.model.replace(/^(Moneybird|Shopify|WooCommerce|Bol|Picqer)/, '').replace(/([A-Z])/g, ' $1').trim();
}

function triggerLabel(trigger: string, t: ReturnType<typeof useI18n>['t']): string {
  const labels = t.settings.integrations.connectors.runs;
  if (trigger === 'initial') return labels.initial;
  if (trigger === 'manual') return labels.manual;
  if (trigger === 'webhook') return labels.webhook;
  if (trigger === 'schedule') return labels.schedule;
  return trigger;
}

type Translations = ReturnType<typeof useI18n>['t'];
type ConnectorsTranslations = Translations['settings']['integrations']['connectors'];
type FormatFn = ReturnType<typeof useI18n>['format'];

function DirectionSelectContent({ tc }: Readonly<{ tc: ConnectorsTranslations }>) {
  return (
    <SelectContent>
      <SelectItem value="inbound">{tc.settings.directionInbound}</SelectItem>
      <SelectItem value="outbound">{tc.settings.directionOutbound}</SelectItem>
      <SelectItem value="bidirectional">{tc.settings.directionBidirectional}</SelectItem>
    </SelectContent>
  );
}

interface RecordsPanelProps {
  records: ConnectorSyncedRecord[];
  tc: ConnectorsTranslations;
  language: string;
  format: FormatFn;
}

function RecordsPanel({ records, tc, language, format }: Readonly<RecordsPanelProps>) {
  if (records.length === 0) {
    return <p className="text-muted-foreground py-10 text-center text-sm">{tc.records.empty}</p>;
  }
  return (
    <>
      <ul className="divide-y">
        {records.map((record) => (
          <li key={record.id} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{record.label}</p>
              <p className="text-muted-foreground truncate text-[11px]">
                {tc.types[recordTypeKey(record)]}
                {record.lastSyncedAt ? ` · ${relativeTime(record.lastSyncedAt, language)}` : ''}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-3 text-[11px]">
        {format(tc.records.showingRecent, { count: records.length })}
      </p>
    </>
  );
}

interface RunItemProps {
  run: ConnectorSyncRun;
  connection: ConnectorConnection;
  t: Translations;
  language: string;
}

function RunItem({ run, connection, t, language }: Readonly<RunItemProps>) {
  const tc = t.settings.integrations.connectors;
  return (
    <li className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{runLabel(run, connection, t)}</p>
        <p className="text-muted-foreground mt-0.5 text-[11px]">
          {run.recordsCreated} {tc.runs.created} · {run.recordsModified} {tc.runs.updated}
          {run.recordsSkipped > 0 ? ` · ${run.recordsSkipped} ${tc.runs.skipped}` : ''}
          {run.recordsFailed > 0 ? ` · ${run.recordsFailed} ${tc.runs.failed}` : ''}
        </p>
        <p className="text-muted-foreground mt-0.5 text-[11px]">
          {relativeTime(run.startedAt, language)} · {triggerLabel(run.trigger, t)}
        </p>
        {run.error ? (
          <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{run.error}</p>
        ) : null}
        {run.errorSamples && run.errorSamples.length > 0 ? (
          <ul className="mt-1 space-y-0.5">
            {run.errorSamples.slice(0, 3).map((sample) => (
              <li
                key={`${sample.externalId}:${sample.message}`}
                className="text-[11px] text-red-600/90 dark:text-red-400/90"
              >
                {sample.externalId !== '-' ? `${sample.externalId}: ` : ''}
                {sample.message}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <Badge variant="outline" className={`shrink-0 text-[11px] ${STATUS_CLASSES[run.status] ?? ''}`}>
        {tc.health[run.status as keyof typeof tc.health] ?? run.status}
      </Badge>
    </li>
  );
}

interface RunsPanelProps {
  runs: ConnectorSyncRun[];
  connection: ConnectorConnection;
  t: Translations;
  language: string;
}

function RunsPanel({ runs, connection, t, language }: Readonly<RunsPanelProps>) {
  if (runs.length === 0) {
    return (
      <p className="text-muted-foreground py-10 text-center text-sm">
        {t.settings.integrations.connectors.runs.empty}
      </p>
    );
  }
  return (
    <ul className="space-y-3">
      {runs.map((run) => (
        <RunItem key={run.id} run={run} connection={connection} t={t} language={language} />
      ))}
    </ul>
  );
}

interface SyncObjectRowProps {
  sync: ConnectorSyncDef;
  on: boolean;
  objectDirection: SyncDirection;
  canManage: boolean;
  tc: ConnectorsTranslations;
  /** The object only syncs into WeldSuite (Moneybird bank data). */
  inboundOnly?: boolean;
  /** The provider has no sync direction to choose (bol). */
  noDirection?: boolean;
  onToggle: (checked: boolean) => void;
  onDirectionChange: (value: SyncDirection) => void;
}

function SyncObjectRow({
  sync,
  on,
  objectDirection,
  canManage,
  tc,
  inboundOnly = false,
  noDirection = false,
  onToggle,
  onDirectionChange,
}: Readonly<SyncObjectRowProps>) {
  const hintId = `sync-direction-hint-${sync.settingKey}`;
  return (
    <div className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
        <p className="text-sm">
          {(tc.settings as Record<string, string>)[sync.settingKey] ?? sync.settingKey}
        </p>
        <Switch checked={on} disabled={!canManage} onCheckedChange={onToggle} />
      </div>
      {on && inboundOnly ? (
        <div className="flex flex-col gap-1 sm:items-end">
          <Select value="inbound" disabled>
            <SelectTrigger className="h-8 w-full sm:w-[160px]" aria-describedby={hintId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inbound">{tc.settings.directionInboundOnly}</SelectItem>
            </SelectContent>
          </Select>
          <p id={hintId} className="text-muted-foreground text-[11px] sm:max-w-[240px] sm:text-right">
            {tc.settings.directionInboundOnlyHint}
          </p>
        </div>
      ) : null}
      {on && !inboundOnly && !noDirection ? (
        <Select
          value={objectDirection}
          disabled={!canManage}
          onValueChange={(value) => onDirectionChange(value as SyncDirection)}
        >
          <SelectTrigger className="h-8 w-full sm:w-[160px]">
            <SelectValue />
          </SelectTrigger>
          <DirectionSelectContent tc={tc} />
        </Select>
      ) : null}
    </div>
  );
}

/** A Moneybird connection on an edition with the two-way sync (ADR INT-013). */
function isMoneybirdTwoWay(connection: ConnectorConnection | undefined): boolean {
  return connection?.provider === 'moneybird' && isFeatureAvailable('moneybirdTwoWay');
}

/** Whether the draft settings send any object to Moneybird. */
function draftSendsToMoneybird(
  twoWay: boolean,
  syncs: ConnectorConnection['syncs'],
  enabledSyncs: string[],
  directions: Record<string, SyncDirection>,
  fallback: SyncDirection,
): boolean {
  if (!twoWay) return false;
  return syncs.some(
    (sync) =>
      MONEYBIRD_SENDABLE_KEYS.has(sync.settingKey)
      && settingEnabled(enabledSyncs, sync)
      && (directions[sync.settingKey] ?? fallback) !== 'inbound',
  );
}

/** Moneybird bank data only ever comes into WeldSuite. */
function moneybirdInboundOnly(twoWay: boolean, settingKey: string): boolean {
  return twoWay && MONEYBIRD_INBOUND_ONLY_KEYS.has(settingKey);
}

interface MoneybirdLiveUpdatesProps {
  shown: boolean;
  connectionId: string;
  webhookCount: number | undefined;
  canManage: boolean;
  tc: ConnectorsTranslations;
}

/**
 * Whether Moneybird is sending changes through its webhooks, with a way to
 * turn them on again when they are off. The state is written out, not only
 * coloured.
 */
function MoneybirdLiveUpdates({ shown, connectionId, webhookCount, canManage, tc }: Readonly<MoneybirdLiveUpdatesProps>) {
  const repair = useRepairLiveUpdates();
  if (!shown) return null;
  const on = (webhookCount ?? 0) > 0;
  const hintId = 'moneybird-live-updates-hint';
  const turnOn = () => {
    repair.mutate(connectionId, {
      onSuccess: (result) => {
        if (result.data.warning) {
          toast.error(result.data.warning);
        } else {
          toast.success(tc.moneybirdLive.turnedOn);
        }
      },
      onError: () => toast.error(tc.moneybirdLive.turnOnFailed),
    });
  };
  return (
    <div className="mb-4 flex flex-col gap-2 rounded-lg border px-3 py-2.5 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium">{tc.moneybirdLive.title}</p>
        <p id={hintId} className="text-muted-foreground text-xs">
          {on ? tc.moneybirdLive.onHint : tc.moneybirdLive.offHint}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {!on && canManage ? (
          <Button size="sm" variant="outline" onClick={turnOn} disabled={repair.isPending}>
            {repair.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            {tc.moneybirdLive.turnOn}
          </Button>
        ) : null}
        <Badge
          variant="outline"
          aria-describedby={hintId}
          className={`text-[11px] ${on ? STATUS_CLASSES.active : STATUS_CLASSES.paused}`}
        >
          {on ? tc.moneybirdLive.on : tc.moneybirdLive.off}
        </Badge>
      </div>
    </div>
  );
}

function MoneybirdTwoWayExplainer({ shown, tc }: Readonly<{ shown: boolean; tc: ConnectorsTranslations }>) {
  if (!shown) return null;
  return (
    <div className="bg-muted/40 mt-3 rounded-lg border px-3 py-2.5">
      <p className="text-xs font-medium">{tc.moneybirdLive.twoWayTitle}</p>
      <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">{tc.moneybirdLive.twoWayBody}</p>
    </div>
  );
}

interface ConnectionActionsBarProps {
  connection: ConnectorConnection;
  canManage: boolean;
  tc: ConnectorsTranslations;
  syncPending: boolean;
  pausePending: boolean;
  onSync: (full: boolean) => void;
  onPause: (paused: boolean) => void;
  onDisconnect: (connection: ConnectorConnection) => void;
}

function ConnectionActionsBar({
  connection,
  canManage,
  tc,
  syncPending,
  pausePending,
  onSync,
  onPause,
  onDisconnect,
}: Readonly<ConnectionActionsBarProps>) {
  const isPaused = connection.status === 'paused';
  return (
    <div className="flex items-center gap-2 border-b px-6 py-3">
      <Button size="sm" onClick={() => onSync(false)} disabled={syncPending || !canManage}>
        {syncPending ? (
          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
        ) : (
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
        )}
        {tc.syncNow}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={!canManage} aria-label={tc.moreActions}>
            <EllipsisVertical className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onClick={() => onSync(true)} disabled={syncPending}>
            <RefreshCw className="mr-2 h-3.5 w-3.5" />
            {tc.fullResync}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onPause(!isPaused)} disabled={pausePending}>
            {isPaused ? (
              <Play className="mr-2 h-3.5 w-3.5" />
            ) : (
              <Pause className="mr-2 h-3.5 w-3.5" />
            )}
            {isPaused ? tc.resume : tc.pause}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onClick={() => onDisconnect(connection)}
          >
            <Link2Off className="mr-2 h-3.5 w-3.5" />
            {tc.disconnect}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

interface EntityFieldProps {
  tc: ConnectorsTranslations;
  activeEntities: Array<{ id: string; name: string }>;
  currentEntityId: string;
  canManage: boolean;
  onChange: (entityId: string) => void;
}

function EntityField({ tc, activeEntities, currentEntityId, canManage, onChange }: Readonly<EntityFieldProps>) {
  return (
    <div className="mb-4 space-y-1.5">
      <Label htmlFor="connection-entity">{tc.settings.entityLabel}</Label>
      <p className="text-muted-foreground text-xs">{tc.settings.entityDescription}</p>
      {activeEntities.length === 0 ? (
        <p className="text-destructive text-xs">{tc.settings.entityMissing}</p>
      ) : (
        <Select value={currentEntityId} onValueChange={onChange} disabled={!canManage}>
          <SelectTrigger id="connection-entity">
            <SelectValue placeholder={tc.settings.entityPlaceholder} />
          </SelectTrigger>
          <SelectContent>
            {activeEntities.map((entity) => (
              <SelectItem key={entity.id} value={entity.id}>
                {entity.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

interface MoneybirdPushSettingsProps {
  connection: ConnectorConnection;
  canManage: boolean;
  twoWay: boolean;
}

/** What WeldBooks sends to Moneybird: only where the two-way sync is on. */
function MoneybirdPushSettings({ connection, canManage, twoWay }: Readonly<MoneybirdPushSettingsProps>) {
  return twoWay ? <MoneybirdPushSettingsPanel connection={connection} canManage={canManage} /> : null;
}

const BOL_DEFAULT_SETTINGS: BolConnectionSettings = { delivery: '1-2' };
const BOL_DEFAULT_CUTOFF: BolCutoffHour = '17:00';

/** The delivery time bol shows on every offer of the account. */
function BolDeliverySettings({
  value,
  canManage,
  onChange,
}: Readonly<{ value: BolConnectionSettings; canManage: boolean; onChange: (next: BolConnectionSettings) => void }>) {
  const { t, format } = useI18n();
  const copy = t.settings.integrations.bol.delivery;
  const nextDay = value.delivery === '0-1';
  return (
    <div className="mb-4 space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="bol-delivery">{copy.label}</Label>
        <p id="bol-delivery-hint" className="text-muted-foreground text-xs">{copy.description}</p>
        <Select
          value={value.delivery}
          disabled={!canManage}
          onValueChange={(next) => {
            const delivery = next as BolDeliveryCode;
            onChange(delivery === '0-1' ? { delivery, cutoff: value.cutoff ?? BOL_DEFAULT_CUTOFF } : { delivery });
          }}
        >
          <SelectTrigger id="bol-delivery" aria-describedby="bol-delivery-hint">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BOL_DELIVERY_CODES.map((code) => (
              <SelectItem key={code} value={code}>
                {copy.options[code]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {nextDay ? (
        <div className="space-y-1.5">
          <Label htmlFor="bol-cutoff">{copy.cutoffLabel}</Label>
          <p id="bol-cutoff-hint" className="text-muted-foreground text-xs">{copy.cutoffDescription}</p>
          <Select
            value={value.cutoff ?? BOL_DEFAULT_CUTOFF}
            disabled={!canManage}
            onValueChange={(next) => onChange({ delivery: value.delivery, cutoff: next as BolCutoffHour })}
          >
            <SelectTrigger id="bol-cutoff" aria-describedby="bol-cutoff-hint">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BOL_CUTOFF_HOURS.map((hour) => (
                <SelectItem key={hour} value={hour}>
                  {format(copy.cutoffOption, { time: hour })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  );
}

/** Accounting connectors import into a WeldBooks entity. */
const ENTITY_PROVIDERS = new Set(['moneybird']);

/** Why the settings draft can't be saved, or null. */
function settingsDraftError(
  tc: ConnectorsTranslations,
  draft: { entityMissing: boolean; noEntities: boolean },
): string | null {
  if (draft.entityMissing) return draft.noEntities ? tc.settings.entityMissing : tc.settings.entityRequired;
  return null;
}

/** The settings as they are being edited: what was changed, over what the connection has. */
function useSettingsDraft(connection: ConnectorConnection | undefined) {
  const [enabledSyncs, setEnabledSyncs] = useState<string[] | null>(null);
  const [direction, setDirection] = useState<SyncDirection | null>(null);
  const [objectDirections, setObjectDirections] = useState<Record<string, SyncDirection> | null>(null);
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [bolDraft, setBolDraft] = useState<BolConnectionSettings | null>(null);
  const needsEntity = ENTITY_PROVIDERS.has(connection?.provider ?? '');
  const savedEntityId = connection?.entityId ?? '';

  /** Only what changed goes to the server. */
  const changes = {
    ...(enabledSyncs !== null ? { enabledSyncs } : {}),
    ...(direction !== null ? { direction } : {}),
    ...(objectDirections !== null ? { objectSyncDirections: objectDirections } : {}),
    ...(needsEntity && selectedEntityId !== null && selectedEntityId !== savedEntityId
      ? { entityId: selectedEntityId }
      : {}),
    ...(bolDraft !== null ? { settings: { bol: bolDraft } } : {}),
  };

  return {
    needsEntity,
    bolSettings: bolDraft ?? connection?.settings?.bol ?? BOL_DEFAULT_SETTINGS,
    currentSyncs: enabledSyncs ?? connection?.enabledSyncs ?? [],
    currentDirection: direction ?? connection?.direction ?? 'inbound',
    currentObjectDirections: objectDirections ?? connection?.objectSyncDirections ?? {},
    currentEntityId: selectedEntityId ?? savedEntityId,
    changes,
    settingsDirty: Object.keys(changes).length > 0,
    setEnabledSyncs,
    setDirection,
    setObjectDirections,
    setSelectedEntityId,
    setBolDraft,
    resetDraft: () => {
      setEnabledSyncs(null);
      setDirection(null);
      setObjectDirections(null);
      setSelectedEntityId(null);
      setBolDraft(null);
    },
  };
}

interface ConnectionDetailsProps {
  connectionId: string | null;
  onOpenChange: (open: boolean) => void;
  onDisconnect: (connection: ConnectorConnection) => void;
  canManage: boolean;
}

export function ConnectionDetails({ connectionId, onOpenChange, onDisconnect, canManage }: Readonly<ConnectionDetailsProps>) {
  const { t, language, format } = useI18n();
  const tc = t.settings.integrations.connectors;
  const { data, isLoading } = useConnectorConnection(connectionId, { pollWhileRunning: true });
  const running = data?.data?.lastSyncStatus === 'running';
  const { data: runsData } = useConnectorSyncRuns(connectionId, { pollWhileRunning: running });
  const { data: recordsData } = useConnectorRecords(connectionId, { pollWhileRunning: running });
  const triggerSync = useTriggerConnectorSync();
  const setPaused = useSetConnectorPaused();
  const update = useUpdateConnector();

  const connection = data?.data;
  const runs = runsData?.data ?? [];
  const records = recordsData?.data ?? [];
  const {
    needsEntity,
    bolSettings,
    currentSyncs,
    currentDirection,
    currentObjectDirections,
    currentEntityId,
    changes,
    settingsDirty,
    setEnabledSyncs,
    setDirection,
    setObjectDirections,
    setSelectedEntityId,
    setBolDraft,
    resetDraft,
  } = useSettingsDraft(connection);
  const isBol = connection?.provider === 'bol';
  const moneybirdTwoWay = isMoneybirdTwoWay(connection);
  const sendsToMoneybird = draftSendsToMoneybird(
    moneybirdTwoWay,
    connection?.syncs ?? [],
    currentSyncs,
    currentObjectDirections,
    currentDirection,
  );
  const workspaceId = useWorkspaceId();
  const { data: entities = [] } = useQuery<Array<{ id: string; name: string; isActive?: boolean | null }>>({
    queryKey: accountingEntitiesQueryKey(workspaceId),
    enabled: Boolean(connectionId) && needsEntity,
    queryFn: async () => {
      const res = await weldbooksApi.get<
        { data: Array<{ id: string; name: string; isActive?: boolean | null }> }
        | Array<{ id: string; name: string; isActive?: boolean | null }>
      >('/accounting-entities');
      return Array.isArray(res) ? res : res.data ?? [];
    },
  });
  const activeEntities = entities.filter((entity) => entity.isActive !== false);

  const handleSync = (full: boolean) => {
    if (!connectionId) return;
    triggerSync.mutate(
      { connectionId, full },
      {
        onSuccess: () => toast.success(tc.syncStarted),
        onError: () => toast.error(tc.syncFailed),
      },
    );
  };

  const handlePause = (paused: boolean) => {
    if (!connectionId) return;
    setPaused.mutate(
      { connectionId, paused },
      {
        onSuccess: () => toast.success(paused ? tc.pausedToast : tc.resumedToast),
        onError: () => toast.error(paused ? tc.pauseFailed : tc.resumeFailed),
      },
    );
  };

  const handleSaveSettings = () => {
    if (!connectionId) return;
    const invalid = settingsDraftError(tc, {
      entityMissing: needsEntity && !currentEntityId,
      noEntities: activeEntities.length === 0,
    });
    if (invalid) {
      toast.error(invalid);
      return;
    }
    update.mutate(
      {
        connectionId,
        ...changes,
      },
      {
        onSuccess: () => {
          toast.success(tc.settings.saved);
          resetDraft();
        },
        onError: () => toast.error(tc.settings.saveFailed),
      },
    );
  };

  const lastSync = relativeTime(connection?.lastSyncAt, language);

  return (
    <Sheet
      open={Boolean(connectionId)}
      onOpenChange={(open) => {
        if (!open) resetDraft();
        onOpenChange(open);
      }}
    >
      <SheetContent className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <SheetHeader className="space-y-1 border-b p-6 pr-12">
          <div className="flex items-center gap-2">
            <SheetTitle className="truncate text-base font-semibold">
              {connection?.displayName ?? connection?.label ?? tc.title}
            </SheetTitle>
            {connection ? (
              <Badge variant="outline" className={`shrink-0 text-[11px] ${STATUS_CLASSES[connection.status] ?? ''}`}>
                {tc.status[connection.status] ?? connection.status}
              </Badge>
            ) : null}
          </div>
          <SheetDescription className="text-muted-foreground text-xs">
            {[
              connection?.externalAccountId,
              format(tc.recordsSynced, { count: connection?.recordsSynced ?? 0 }),
              lastSync ? `${tc.lastSync} ${lastSync}` : tc.lastSyncNever,
            ]
              .filter(Boolean)
              .join(' · ')}
          </SheetDescription>
        </SheetHeader>

        {isLoading || !connection ? (
          <div className="flex flex-1 items-center justify-center py-16">
            <Loader2 className="text-muted-foreground h-5 w-5 animate-spin" />
          </div>
        ) : (
          <>
            <ConnectionActionsBar
              connection={connection}
              canManage={canManage}
              tc={tc}
              syncPending={triggerSync.isPending}
              pausePending={setPaused.isPending}
              onSync={handleSync}
              onPause={handlePause}
              onDisconnect={onDisconnect}
            />

            {connection.lastError && (connection.status === 'sync_error' || connection.status === 'auth_error') ? (
              <p className="border-b bg-red-50 px-6 py-2.5 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {connection.lastError}
              </p>
            ) : null}

            <Tabs defaultValue="records" className="flex min-h-0 flex-1 flex-col gap-0">
              <div className="px-6 pt-3">
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="records">{tc.records.title}</TabsTrigger>
                  <TabsTrigger value="activity">{tc.runs.title}</TabsTrigger>
                  <TabsTrigger value="settings">{tc.settings.title}</TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value="records" className="mt-0 min-h-0 flex-1 overflow-y-auto px-6 py-4">
                <RecordsPanel records={records} tc={tc} language={language} format={format} />
              </TabsContent>

              <TabsContent value="activity" className="mt-0 min-h-0 flex-1 overflow-y-auto px-6 py-4">
                <RunsPanel runs={runs} connection={connection} t={t} language={language} />
              </TabsContent>

              <TabsContent value="settings" className="mt-0 min-h-0 flex-1 overflow-y-auto px-6 py-4">
                {needsEntity ? (
                  <EntityField
                    tc={tc}
                    activeEntities={activeEntities}
                    currentEntityId={currentEntityId}
                    canManage={canManage}
                    onChange={setSelectedEntityId}
                  />
                ) : null}

                <MoneybirdPushSettings connection={connection} canManage={canManage} twoWay={moneybirdTwoWay} />

                {isBol ? (
                  <BolDeliverySettings value={bolSettings} canManage={canManage} onChange={setBolDraft} />
                ) : (
                  <div className="mb-4 space-y-1.5">
                    <Label htmlFor="connection-direction">{tc.settings.directionLabel}</Label>
                    <p className="text-muted-foreground text-xs">{tc.settings.directionDescription}</p>
                    <Select
                      value={currentDirection}
                      disabled={!canManage}
                      onValueChange={(value) => setDirection(value as SyncDirection)}
                    >
                      <SelectTrigger id="connection-direction">
                        <SelectValue />
                      </SelectTrigger>
                      <DirectionSelectContent tc={tc} />
                    </Select>
                  </div>
                )}

                <MoneybirdLiveUpdates
                  shown={moneybirdTwoWay}
                  connectionId={connection.id}
                  webhookCount={connection.webhookCount}
                  canManage={canManage}
                  tc={tc}
                />

                <div className="mb-2">
                  <p className="text-sm font-medium">{tc.settings.objectsLabel}</p>
                  <p className="text-muted-foreground text-xs">
                    {isBol ? t.settings.integrations.bol.syncDescription : tc.settings.objectsDescription}
                  </p>
                </div>
                <div className="divide-y rounded-lg border">
                  {[...new Map(connection.syncs.map((sync) => [sync.settingKey, sync])).values()].map((sync) => (
                    <SyncObjectRow
                      key={sync.settingKey}
                      sync={sync}
                      on={settingEnabled(currentSyncs, sync)}
                      objectDirection={currentObjectDirections[sync.settingKey] ?? currentDirection}
                      canManage={canManage}
                      tc={tc}
                      inboundOnly={moneybirdInboundOnly(moneybirdTwoWay, sync.settingKey)}
                      noDirection={isBol}
                      onToggle={(checked) => {
                        const without = currentSyncs.filter(
                          (value) => value !== sync.settingKey && value !== sync.syncName,
                        );
                        setEnabledSyncs(checked ? [...without, sync.settingKey] : without);
                      }}
                      onDirectionChange={(value) => {
                        setObjectDirections({
                          ...currentObjectDirections,
                          [sync.settingKey]: value,
                        });
                      }}
                    />
                  ))}
                </div>
                <MoneybirdTwoWayExplainer shown={sendsToMoneybird} tc={tc} />
                {canManage ? (
                  <Button
                    size="sm"
                    className="mt-4"
                    onClick={handleSaveSettings}
                    disabled={update.isPending || !settingsDirty}
                  >
                    {update.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                    {tc.settings.save}
                  </Button>
                ) : null}

                {isBol ? null : (
                  <div className="mt-6 space-y-2 border-t pt-4">
                    <p className="text-sm font-medium">{tc.settings.mappingsLabel}</p>
                    <p className="text-muted-foreground text-xs">{tc.settings.mappingsDescription}</p>
                    <ConnectorFieldMappingEditor
                      connectionId={connection.id}
                      syncs={connection.syncs}
                      canManage={canManage}
                    />
                  </div>
                )}
                <p className="text-muted-foreground mt-4 text-[11px] leading-relaxed">
                  {isBol ? t.settings.integrations.bol.pollHint : tc.webhookHint}
                </p>
              </TabsContent>
            </Tabs>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
