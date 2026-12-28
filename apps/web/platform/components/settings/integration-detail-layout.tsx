import * as React from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { useRouter } from '@/lib/router';
import { Button } from '@weldsuite/ui/components/button';
import { useOutsideEuSwitchedOff } from '@/hooks/queries/use-outside-eu-queries';
import { OutsideEuSwitchedOff } from '@/components/outside-eu/outside-eu-notice';
import {
  Calendar,
  ChevronLeft,
  Loader2,
  CheckCircle,
  TrendingUp,
  Headphones,
  MessageSquare,
  CheckSquare,
  Server,
  Calculator,
  Layers,
  type LucideIcon,
} from 'lucide-react';

interface Resource {
  label: string;
  href: string;
  icon: LucideIcon;
}

interface IntegrationDetailLayoutProps {
  name: string;
  description: string;
  category: string;
  /** The category's icon; guessed from the category's name when left out. */
  categoryIcon?: LucideIcon;
  icon: React.ReactNode;
  connected: boolean;
  isLoading?: boolean;
  isWorking?: boolean;
  canManage?: boolean;
  connectLabel?: string;
  disconnectLabel?: string;
  onConnect?: () => void;
  onDisconnect?: () => void;
  provider?: string;
  /** The provider's logo under "Built by"; the page's own icon when left out (WeldSuite's mark for WeldSuite). */
  providerIcon?: React.ReactNode;
  /**
   * Replaces the header's connect button: for a page whose connection is
   * managed by a section further down (WeldConnect's workflow connection).
   */
  headerAction?: React.ReactNode;
  resources?: Resource[];
  overview: string;
  children?: React.ReactNode;
  backHref?: string;
  backLabel?: string;
  /** The integration code (`slack`, `gmail`, …): says so when its service outside the EU is switched off. */
  outsideEuCode?: string;
}

function getCategoryIcon(category: string): LucideIcon {
  const c = category.toLowerCase();
  if (c.includes('sales') || c.includes('marketing') || c.includes('crm') || c.includes('commerce') || c === 'customers') return TrendingUp;
  // i18n-ignore: category id match, not copy
  if (c.includes('customer support') || c.includes('helpdesk') || (c.includes('support') && !c.includes('chat'))) return Headphones;
  if (c.includes('communication') || c.includes('mail') || c.includes('chat') || c.includes('meet') || c.includes('email')) return MessageSquare;
  if (c.includes('calend') || c.includes('agenda')) return Calendar;
  if (c.includes('productivity') || c.includes('project') || c.includes('task') || c === 'work') return CheckSquare;
  if (c.includes('infrastructure') || c.includes('host') || c.includes('storage') || c.includes('drive') || c.includes('domain')) return Server;
  if (c.includes('finance') || c.includes('accounting') || c.includes('books') || c.includes('billing')) return Calculator;
  if (c.includes('developer') || c.includes('api') || c.includes('mcp')) return Server;
  return Layers;
}

export function IntegrationDetailLayout({
  name,
  description,
  category,
  categoryIcon,
  icon,
  connected,
  isLoading,
  isWorking,
  canManage = true,
  connectLabel,
  disconnectLabel,
  onConnect,
  onDisconnect,
  provider = 'WeldSuite',
  providerIcon,
  headerAction,
  resources = [],
  overview,
  children,
  backHref = '/settings/integrations',
  backLabel,
  outsideEuCode,
}: Readonly<IntegrationDetailLayoutProps>) {
  const t = useTranslations();
  const router = useRouter();
  const switchedOff = useOutsideEuSwitchedOff(outsideEuCode);
  const CategoryIcon = categoryIcon ?? getCategoryIcon(category);
  const resolvedConnectLabel = connectLabel ?? t('sweep.settings.integrationConnectionCard.connect');
  const resolvedDisconnectLabel = disconnectLabel ?? t('sweep.settings.integrationConnectionCard.disconnect');
  const resolvedBackLabel = backLabel ?? t('sweep.settings.integrationDetailLayout.back');
  const connectionActionLabel = connected ? resolvedDisconnectLabel : resolvedConnectLabel;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 pt-6 pb-[72px] sm:px-6 sm:pt-8">
        {/* Back Link */}
        <Button
          type="button"
          variant="ghost"
          onClick={() => router.push(backHref)}
          // Pulled left by its own padding, so its arrow stands above the page's left edge.
          className="-ml-3 mb-8 inline-flex items-center text-sm text-muted-foreground hover:text-foreground has-[>svg]:-ml-2.5"
        >
          <ChevronLeft className="h-4 w-4 mr-1" />
          {resolvedBackLabel}
        </Button>

        {/* Header */}
        <header className="mb-8 flex flex-col items-start gap-4 sm:flex-row sm:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <div className="w-14 h-14 rounded-xl bg-white dark:bg-background border border-gray-200 dark:border-border flex items-center justify-center shrink-0">
              {icon}
            </div>
            <div className="relative top-px min-w-0">
              <div className="flex items-center gap-2 mb-0 leading-tight">
                <h1 className="text-2xl font-semibold text-foreground leading-tight">{name}</h1>
              </div>
              <p className="text-muted-foreground">{description}</p>
              {/* EU edition: switched off in Services outside the EU, so it can't be connected yet. */}
              {outsideEuCode ? <OutsideEuSwitchedOff code={outsideEuCode} className="mt-2" /> : null}
            </div>
          </div>

          {headerAction ? <div className="shrink-0">{headerAction}</div> : null}
          {!headerAction && canManage && (
            <Button
              variant={connected ? 'outline' : 'default'}
              disabled={isLoading || isWorking || (!connected && switchedOff)}
              className={connected ? 'shrink-0 hover:text-destructive' : 'shrink-0'}
              onClick={() => {
                if (connected) onDisconnect?.();
                else onConnect?.();
              }}
            >
              {isWorking || isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                connectionActionLabel
              )}
            </Button>
          )}
          {!headerAction && !canManage && connected && (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle className="h-4 w-4" />
              {t('sweep.settings.integrationConnectionCard.connected')}
            </span>
          )}
        </header>

        <hr className="border-border/70 mb-8" />

        {/* Two columns; on a phone the details stand above the text. */}
        <div className="flex flex-col gap-4 md:flex-row md:gap-16">
          {/* Left Sidebar */}
          <div className="shrink-0 md:w-48">
            <div className="mb-6">
              <p className="text-xs text-muted-foreground mb-2">{t('sweep.settings.integrationDetailLayout.category')}</p>
              <div className="flex items-center gap-2">
                <CategoryIcon className="w-4 h-4 text-muted-foreground" />
                <span className="text-sm text-foreground">{category}</span>
              </div>
            </div>

            <div className="mb-6">
              <p className="text-xs text-muted-foreground mb-2">{t('sweep.settings.integrationDetailLayout.builtBy')}</p>
              <div className="flex items-center gap-2">
                {provider === 'WeldSuite' && !providerIcon ? (
                  <>
                    <img
                      src="/assets/images/weldsuite/logo-light.png"
                      alt=""
                      className="h-4 w-4 dark:hidden"
                    />
                    <img
                      src="/assets/images/weldsuite/logo-dark.png"
                      alt=""
                      className="h-4 w-4 hidden dark:block"
                    />
                  </>
                ) : (
                  // The provider's own logo in colour, shrunk to the row's 16px.
                  <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center [&>*]:size-4!">
                    {providerIcon ?? icon}
                  </span>
                )}
                <span className="text-sm text-foreground">{provider}</span>
              </div>
            </div>

            {resources.length > 0 && (
              <div className="mb-6">
                <p className="text-xs text-muted-foreground mb-2">{t('sweep.settings.integrationDetailLayout.resources')}</p>
                <div className="space-y-2">
                  {resources.map(({ label, href, icon: Icon }) => (
                    <a
                      key={label}
                      href={href}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="flex items-center gap-2 text-sm text-foreground hover:text-primary transition-colors"
                    >
                      <Icon className="h-4 w-4 text-muted-foreground" />
                      {label}
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Main Content */}
          <div className="min-w-0 md:flex-1">
            <div className="mb-10">
              <h2 className="text-xl font-semibold text-foreground mb-4">{t('sweep.settings.integrationDetailLayout.overview')}</h2>
              <p className="text-muted-foreground leading-relaxed">{overview}</p>
            </div>

            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

;
