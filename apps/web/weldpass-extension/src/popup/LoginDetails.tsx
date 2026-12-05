/**
 * A login's details page, opened by clicking its row. It is the platform's
 * object panel, as WeldCRM's company and person profiles use it:
 * `EntityDetailView` (in panel mode, which takes the whole popup at its
 * width, as on a phone), `PageTabs` as `ObjectPanelTabs` sets them up, and
 * `PropertyRowLayout` rows on the details tab.
 *
 * - Details: username, password (revealed only when asked, as with Copy),
 *   2FA code, the login's custom fields (ADR PASS-012: sealed with the
 *   password, so they come with its reveal), website, vault, when it changed.
 * - History: the login's versions: who changed it when, never a password.
 */

import { useEffect, useState } from 'react';
import {
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Globe,
  History,
  KeyRound,
  ShieldCheck,
  Tag,
  User,
  Vault as VaultIcon,
} from 'lucide-react';
import type {
  WeldPassCustomField,
  WeldPassItem,
  WeldPassItemVersion,
} from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { formatCustomFieldDate } from '@weldsuite/app-api-client/schemas/weldpass-items';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { EntityDetailView } from '@weldsuite/ui/components/entity-detail-view';
import { PageTabs } from '@weldsuite/ui/components/page-tabs';
import { PropertyRowLayout, PropertyValue } from '@weldsuite/ui/components/property-row';
import { revealPassword } from '../lib/actions';
import { SquareArrowUpRightExit } from '../lib/icons';
import { openTab } from '../lib/chrome-page';
import { errorMessageKey } from '../lib/errors';
import { t, textLanguage, tPlural, type MessageKey } from '../lib/i18n';
import { safeExternalUrl } from '../lib/urls';
import type { PopupApi } from './api';
import { copyText } from './clipboard';
import { useAsync, type Notify } from './hooks';
import { Empty, IconAction, LoadError, Loading, SiteIcon } from './list';

type Tab = 'details' | 'history';

const HISTORY_ACTION: Record<string, MessageKey> = {
  created: 'historyCreated',
  updated: 'historyUpdated',
  restored: 'historyRestored',
  deleted: 'historyDeleted',
};

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(textLanguage(), { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

const MASK = '••••••••••••';

/** What one reveal gave: the password and the custom fields. */
interface Revealed {
  password: string | null;
  customFields: WeldPassCustomField[];
}

/** "123 456": easier to read and type. */
function formatCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

export function LoginDetails({
  item,
  api,
  vaultName,
  canFill,
  onFill,
  onClose,
  notify,
}: Readonly<{
  item: WeldPassItem;
  api: PopupApi;
  vaultName: string | null;
  canFill: boolean;
  onFill: () => void;
  onClose: () => void;
  notify: Notify;
}>) {
  const [tab, setTab] = useState<Tab>('details');
  const [revealed, setRevealed] = useState<Revealed | null>(null);
  // Hidden custom fields shown one by one, by id.
  const [shownFields, setShownFields] = useState<ReadonlySet<string>>(() => new Set());
  const password = revealed?.password ?? null;
  const [totp, setTotp] = useState<{ code: string; expiresAt: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const siteUrl = safeExternalUrl(item.url);

  // The 2FA code's countdown; it goes away when the code runs out.
  useEffect(() => {
    if (!totp) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [totp]);
  const totpSeconds = totp ? Math.max(0, Math.round((Date.parse(totp.expiresAt) - now) / 1000)) : 0;
  useEffect(() => {
    if (totp && totpSeconds === 0) setTotp(null);
  }, [totp, totpSeconds]);

  const copy = (text: string, done: string) => copyText(text, done, notify);

  async function attempt(action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      notify('error', t(errorMessageKey(error)));
    }
  }

  const togglePassword = () =>
    attempt(async () => {
      if (revealed !== null) {
        setRevealed(null);
        setShownFields(new Set());
        return;
      }
      const { fields, customFields = [] } = (await api.revealItem(item.vaultId, item.id)).data;
      const value = 'password' in fields && fields.password ? fields.password : null;
      if (value === null) notify('error', t('noPassword'));
      if (value !== null || customFields.length > 0) setRevealed({ password: value, customFields });
    });

  const toggleField = (fieldId: string) =>
    setShownFields((current) => {
      const next = new Set(current);
      if (!next.delete(fieldId)) next.add(fieldId);
      return next;
    });

  const copyPassword = () =>
    attempt(async () => {
      const value = password ?? (await revealPassword(api, item));
      if (value === null) notify('error', t('noPassword'));
      else await copy(value, t('passwordCopied'));
    });

  const showCode = () =>
    attempt(async () => {
      const { code, expiresAt } = (await api.generateTotp(item.vaultId, item.id)).data;
      setTotp({ code, expiresAt });
    });

  return (
    <EntityDetailView
      defaultMode="panel"
      onBack={onClose}
      backPlacement="above"
      onClose={onClose}
      showCloseButton={false}
      showExpandButton={false}
      avatar={<SiteIcon url={item.url} />}
      title={<span className="truncate">{item.title}</span>}
      // Open site on the back row, above Fill.
      backRowActions={
        siteUrl ? (
          <IconAction label={t('openSite')} onClick={() => openTab(siteUrl)}>
            <SquareArrowUpRightExit className="size-4" />
          </IconAction>
        ) : undefined
      }
      actions={
        canFill ? (
          <Button size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={onFill}>
            <KeyRound className="size-3.5" />
            {t('fill')}
          </Button>
        ) : undefined
      }
      tabs={
        <PageTabs
          tabs={[
            { id: 'details', label: t('detailsTab'), icon: FileText },
            { id: 'history', label: t('historyTab'), icon: History },
          ]}
          activeTab={tab}
          onTabChange={(id) => setTab(id as Tab)}
          overflow="dropdown"
          innerClassName="pl-3 pr-3 pt-2"
        />
      }
    >
      {tab === 'details' ? (
        <div className="space-y-1 p-4">
          <PropertyRowLayout
            icon={User}
            label={t('fieldUsername')}
            accessory={
              item.subtitle ? (
                <IconAction label={t('copyUsername')} onClick={() => void copy(item.subtitle ?? '', t('usernameCopied'))}>
                  <Copy className="size-3.5" />
                </IconAction>
              ) : null
            }
          >
            <PropertyValue>{item.subtitle || '—'}</PropertyValue>
          </PropertyRowLayout>

          <PropertyRowLayout
            icon={KeyRound}
            label={t('fieldPassword')}
            accessory={
              <div className="flex items-center">
                <IconAction label={t(revealed === null ? 'showPassword' : 'hidePassword')} onClick={() => void togglePassword()}>
                  {revealed === null ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                </IconAction>
                <IconAction label={t('copyPassword')} onClick={() => void copyPassword()}>
                  <Copy className="size-3.5" />
                </IconAction>
              </div>
            }
          >
            <PropertyValue className="font-mono">{password ?? MASK}</PropertyValue>
          </PropertyRowLayout>

          {item.hasTotp && (
            <TotpRow
              code={totp?.code ?? null}
              seconds={totpSeconds}
              onShow={() => void showCode()}
              onCopy={(code) => void copy(code, tPlural('totpCopied', totpSeconds))}
            />
          )}

          {revealed === null && item.templateId && (
            <p className="px-1 py-1.5 text-xs text-muted-foreground">{t('customFieldsHint')}</p>
          )}
          {revealed?.customFields.map((field) => (
            <CustomFieldRow
              key={field.id}
              field={field}
              shown={shownFields.has(field.id)}
              onToggle={() => toggleField(field.id)}
              onCopy={() => void copy(field.value, t('fieldCopied', field.label))}
            />
          ))}

          <PropertyRowLayout icon={Globe} label={t('fieldUrl')}>
            <PropertyValue>
              {siteUrl ? (
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto min-w-0 max-w-full whitespace-normal break-all p-0 text-left text-[13px] font-normal"
                  onClick={() => openTab(siteUrl)}
                >
                  {item.url}
                </Button>
              ) : (
                '—'
              )}
            </PropertyValue>
          </PropertyRowLayout>

          <PropertyRowLayout icon={VaultIcon} label={t('fieldVault')}>
            <PropertyValue>{vaultName ?? '—'}</PropertyValue>
          </PropertyRowLayout>

          <PropertyRowLayout icon={Clock} label={t('detailsUpdated')}>
            <PropertyValue tabular>{formatDate(item.updatedAt) ?? '—'}</PropertyValue>
          </PropertyRowLayout>

          <PropertyRowLayout icon={History} label={t('detailsPasswordChanged')}>
            <PropertyValue tabular>{formatDate(item.passwordChangedAt) ?? '—'}</PropertyValue>
          </PropertyRowLayout>
        </div>
      ) : (
        <ItemHistory api={api} item={item} />
      )}
    </EntityDetailView>
  );
}

/** A revealed custom field: its value (a hidden one masked until shown) and Copy. */
function CustomFieldRow({
  field,
  shown,
  onToggle,
  onCopy,
}: Readonly<{ field: WeldPassCustomField; shown: boolean; onToggle: () => void; onCopy: () => void }>) {
  const hidden = field.kind === 'hidden';
  const empty = field.value === '';
  let value = field.value;
  if (empty) value = '—';
  else if (hidden && !shown) value = MASK;
  else if (field.kind === 'date') value = formatCustomFieldDate(field.value, textLanguage());

  return (
    <PropertyRowLayout
      icon={Tag}
      label={field.label}
      accessory={
        empty ? null : (
          <div className="flex items-center">
            {hidden && (
              <IconAction label={t(shown ? 'hideField' : 'showField', field.label)} onClick={onToggle}>
                {shown ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </IconAction>
            )}
            <IconAction label={t('copyField', field.label)} onClick={onCopy}>
              <Copy className="size-3.5" />
            </IconAction>
          </div>
        )
      }
    >
      <PropertyValue className={hidden ? 'font-mono' : 'whitespace-pre-wrap break-words'}>{value}</PropertyValue>
    </PropertyRowLayout>
  );
}

/** The 2FA code row: a "Show code" link, then the code with its countdown and Copy. */
function TotpRow({
  code,
  seconds,
  onShow,
  onCopy,
}: Readonly<{ code: string | null; seconds: number; onShow: () => void; onCopy: (code: string) => void }>) {
  if (code === null) {
    return (
      <PropertyRowLayout icon={ShieldCheck} label={t('filterTotp')}>
        <PropertyValue>
          <Button variant="link" size="sm" className="h-auto p-0 text-[13px]" onClick={onShow}>
            {t('showCode')}
          </Button>
        </PropertyValue>
      </PropertyRowLayout>
    );
  }
  return (
    <PropertyRowLayout
      icon={ShieldCheck}
      label={t('filterTotp')}
      accessory={
        <IconAction label={t('copyTotp')} onClick={() => onCopy(code)}>
          <Copy className="size-3.5" />
        </IconAction>
      }
    >
      <PropertyValue tabular className="gap-2 font-mono">
        {formatCode(code)}
        <span className="ml-2 font-sans text-xs text-muted-foreground">{seconds}s</span>
      </PropertyValue>
    </PropertyRowLayout>
  );
}

function ItemHistory({ api, item }: Readonly<{ api: PopupApi; item: WeldPassItem }>) {
  const versions = useAsync(
    async () => (await api.itemVersions(item.vaultId, item.id)).data,
    `${item.vaultId}|${item.id}`,
  );

  if (versions.loading) return <Loading />;
  if (versions.error || !versions.data) return <LoadError error={versions.error} onRetry={versions.reload} />;
  if (versions.data.length === 0) return <Empty>{t('historyEmpty')}</Empty>;

  const newest = Math.max(...versions.data.map((version) => version.version));
  const sorted = [...versions.data].sort((a, b) => b.version - a.version);
  return (
    <ul>
      {sorted.map((version: WeldPassItemVersion) => (
        <li key={version.id} className="flex items-center gap-2.5 border-b border-border/70 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 font-medium">
              {HISTORY_ACTION[version.action] ? t(HISTORY_ACTION[version.action]!) : version.action}
              {version.version === newest && <Badge variant="secondary">{t('historyCurrent')}</Badge>}
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">{formatDate(version.createdAt)}</div>
          </div>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {t('historyVersion', version.version)}
          </span>
        </li>
      ))}
    </ul>
  );
}
