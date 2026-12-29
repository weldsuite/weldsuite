/**
 * The popup's tools, behind the tools icon in the header: a list in the
 * platform's row-list style, each row opening its tool in the popup.
 *
 * - Password generator: the generator.
 * - Password health: the platform's report (leaked, weak, reused and old
 *   logins), from the same `/password-health` endpoint, without a single
 *   password.
 * - Data breach scanner: the leaked ones of that report, or why they weren't
 *   checked (the workspace doesn't use the service, or it didn't answer).
 */

import type { ComponentType, ReactNode } from 'react';
import { ChevronRight, HeartPulse, ShieldAlert, WandSparkles } from 'lucide-react';
import type {
  WeldPassHealthEntry,
  WeldPassPasswordIssue,
} from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@weldsuite/ui/lib/utils';
import { openTab } from '../lib/chrome-page';
import { t, tPlural, type MessageKey } from '../lib/i18n';
import type { PopupApi } from './api';
import { useAsync } from './hooks';
import { Empty, LoadError, Loading, Section, SiteIcon } from './list';

export type ToolView = 'generator' | 'health' | 'breach';

interface Tool {
  view: ToolView;
  icon: ComponentType<{ className?: string }>;
  title: MessageKey;
  body: MessageKey;
}

const TOOLS: Tool[] = [
  { view: 'generator', icon: WandSparkles, title: 'toolGenerator', body: 'toolGeneratorBody' },
  { view: 'health', icon: HeartPulse, title: 'toolHealth', body: 'toolHealthBody' },
  { view: 'breach', icon: ShieldAlert, title: 'toolBreach', body: 'toolBreachBody' },
];

/** The icon tile, as the login rows' site icon. */
function ToolIcon({ icon: Icon }: Readonly<{ icon: Tool['icon'] }>) {
  return (
    <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-[10px] border bg-card">
      <Icon className="size-4 text-muted-foreground" />
    </span>
  );
}

export function ToolsList({ onOpen }: Readonly<{ onOpen: (view: ToolView) => void }>) {
  return (
    <ul>
        {TOOLS.map((tool) => {
          return (
            <li key={tool.title}>
              <button
                type="button"
                onClick={() => onOpen(tool.view)}
                className="flex w-full items-center gap-2.5 border-b border-border/70 px-3 py-2 text-left transition-colors hover:bg-muted/40"
              >
                <ToolIcon icon={tool.icon} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t(tool.title)}</span>
                  <span className="block truncate text-xs text-muted-foreground">{t(tool.body)}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </li>
          );
        })}
    </ul>
  );
}

const ISSUE_ORDER: WeldPassPasswordIssue[] = ['leaked', 'weak', 'reused', 'old'];

/** As on the platform's health page. */
const ISSUE_VARIANT = { leaked: 'destructive', weak: 'destructive', reused: 'warning', old: 'secondary' } as const;

function issueLabel(entry: WeldPassHealthEntry, issue: WeldPassPasswordIssue): string {
  if (issue === 'leaked') return t('healthLeaked');
  if (issue === 'reused') return tPlural('healthReusedOn', entry.reuseCount);
  return t(issue === 'weak' ? 'healthWeak' : 'healthOld');
}

function Stat({ label, value, tone }: Readonly<{ label: string; value: ReactNode; tone?: string }>) {
  return (
    <div className="rounded-[10px] border bg-card px-2.5 py-2">
      <div className={cn('text-base font-semibold tabular-nums', tone)}>{value}</div>
      <div className="truncate text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

/** The platform's password health report, in the popup. */
export function HealthView({ api, serverOrigin }: Readonly<{ api: PopupApi; serverOrigin: string }>) {
  const report = useAsync(async () => (await api.passwordHealth()).data, 'health');

  if (report.loading) return <Loading />;
  if (report.error || !report.data) {
    return <LoadError error={report.error} onRetry={report.reload} />;
  }

  const { checked, healthy, weak, reused, old, items } = report.data;
  return (
    <div className="flex flex-col">
      <div className="grid grid-cols-4 gap-2 px-3 py-3">
        <Stat label={t('healthHealthy')} value={`${healthy}/${checked}`} />
        <Stat label={t('healthWeak')} value={weak} tone={weak > 0 ? 'text-destructive' : undefined} />
        <Stat label={t('healthReused')} value={reused} tone={reused > 0 ? 'text-amber-600 dark:text-amber-400' : undefined} />
        <Stat label={t('healthOld')} value={old} />
      </div>

      <Section title={t('healthAttention')} count={items.length}>
        <HealthIssues checked={checked} items={items} />
      </Section>

      {items.length > 0 && <FixInWebApp serverOrigin={serverOrigin} />}
    </div>
  );
}

function FixInWebApp({ serverOrigin }: Readonly<{ serverOrigin: string }>) {
  return (
    <div className="px-3 py-3">
      <Button
        variant="outline"
        className="h-8 w-full text-sm shadow-none"
        onClick={() => openTab(new URL('/weldpass/health', serverOrigin).href)}
      >
        {t('healthFixInWebApp')}
      </Button>
    </div>
  );
}

/** The logins whose password is in a known data breach. */
export function BreachView({ api, serverOrigin }: Readonly<{ api: PopupApi; serverOrigin: string }>) {
  const report = useAsync(async () => (await api.passwordHealth()).data, 'health');

  if (report.loading) return <Loading />;
  if (report.error || !report.data) {
    return <LoadError error={report.error} onRetry={report.reload} />;
  }

  const { checked, items, leakCheck } = report.data;
  // A server older than the check leaves `leakCheck` out.
  if (!leakCheck || leakCheck === 'off') return <Empty>{t('breachOff')}</Empty>;
  const leaked = items.filter((entry) => entry.issues.includes('leaked'));
  return (
    <div className="flex flex-col">
      {leakCheck === 'incomplete' && (
        <p className="px-3 pt-3 text-xs text-amber-600 dark:text-amber-400">{t('breachIncomplete')}</p>
      )}
      <Section title={t('breachLeaked')} count={leaked.length}>
        {leaked.length > 0 ? <IssueList items={leaked} /> : <Empty>{noLeaksText(checked, leakCheck)}</Empty>}
      </Section>
      {leaked.length > 0 && <FixInWebApp serverOrigin={serverOrigin} />}
    </div>
  );
}

/** An empty list only means "none leaked" when every password was checked. */
function noLeaksText(checked: number, leakCheck: 'on' | 'incomplete'): string {
  if (checked === 0) return t('healthEmpty');
  return t(leakCheck === 'on' ? 'breachNone' : 'breachNoneYet');
}

/** The logins that need attention, with their issues; or why there are none. */
function HealthIssues({ checked, items }: Readonly<{ checked: number; items: WeldPassHealthEntry[] }>) {
  if (checked === 0) return <Empty>{t('healthEmpty')}</Empty>;
  if (items.length === 0) return <Empty>{t('healthAllHealthy')}</Empty>;
  return <IssueList items={items} />;
}

function IssueList({ items }: Readonly<{ items: WeldPassHealthEntry[] }>) {
  return (
    <ul>
      {items.map((entry) => (
        <li key={entry.id} className="flex items-center gap-2.5 border-b border-border/70 px-3 py-2">
          <SiteIcon url={entry.url} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{entry.title}</div>
            <div className="truncate text-xs text-muted-foreground">{entry.subtitle || entry.host || '—'}</div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {ISSUE_ORDER.filter((issue) => entry.issues.includes(issue)).map((issue) => (
              <Badge key={issue} variant={ISSUE_VARIANT[issue]}>
                {issueLabel(entry, issue)}
              </Badge>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
