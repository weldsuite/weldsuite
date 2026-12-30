import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useUser } from '@/lib/auth';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { Link } from '@/lib/router';
import { BreadcrumbHeader } from '@/components/breadcrumb-header';
import { ModuleContent } from '@/components/layout/module-content';
import { AgentChatInput, AgentSuggestions } from '@/components/weldagent/agent-chat-input';
import { useI18n } from '@/lib/i18n/provider';
import { Settings2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { AppIcon } from '@/components/app-icon';
import { AskSuggestions, useAskSuggestions } from '@/components/home/ask-suggestions';
import { ReadyList } from '@/components/home/ready-list';
import { isReadyOffered, useReadyItems } from '@/components/home/use-ready-items';
import { useUserPreferences } from '@/hooks/queries/use-settings-queries';
import { HOME_WIDGETS, emptySlots, isWidgetEnabled, widgetAppIcon, type NullableSlot } from '@/lib/home-widgets/registry';
import type { HomeWidgetSlot, WidgetId, WidgetModule } from '@/lib/home-widgets/types';
import { isFeatureAvailable, isModuleOffered } from '@/lib/edition';

function resolveHomeSlots(prefs: ReturnType<typeof useUserPreferences>['data']): [NullableSlot, NullableSlot] {
  const persisted = prefs?.uiPreferences?.homeWidgets?.slots;
  if (!persisted) return emptySlots();
  return persisted.map((slot) => {
    if (!slot) return null;
    const def = HOME_WIDGETS[slot.widgetId as WidgetId];
    // Edition flags (4.F3): a widget whose module this deployment doesn't serve stays empty,
    // and so does a coming-soon widget that was saved before it was disabled.
    if (!def || !isWidgetEnabled(def.id)) return null;
    const parsed = def.schema.safeParse(slot.settings);
    return {
      widgetId: slot.widgetId as WidgetId,
      settings: parsed.success ? parsed.data : def.defaultSettings,
    } as HomeWidgetSlot;
  }) as [NullableSlot, NullableSlot];
}

/** Where a widget's app opens: every module but `analytics` and `weldsuite` (several apps) is an app at `/<module>`; WeldAgent lives at `/agents`. */
function appPathOf(module: WidgetModule): string | undefined {
  if (module === 'analytics' || module === 'weldsuite') return undefined;
  if (module === 'weldagent') return '/agents';
  return `/${module}`;
}

/** `compact`: something else fills the page, so having no widgets takes one line. */
function HomeWidgetsArea({ compact }: Readonly<{ compact: boolean }>) {
  const { t, format } = useI18n();
  const prefsQuery = useUserPreferences();
  const slots = resolveHomeSlots(prefsQuery.data);
  const filled = slots.filter((s): s is HomeWidgetSlot => s !== null);

  // Only settings that arrived can say there are no widgets.
  if (!prefsQuery.data) {
    if (prefsQuery.isError) {
      return <ErrorState className="min-h-[360px] justify-center" onRetry={() => void prefsQuery.refetch()} />;
    }
    return (
      <ScreenSkeleton inline>
        <Skeleton className="h-[360px] w-full rounded-2xl" />
      </ScreenSkeleton>
    );
  }

  if (filled.length === 0 && compact) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-dashed py-3 pl-4 pr-3">
        <p className="text-sm text-muted-foreground">{t.weldsuiteHome.empty.description}</p>
        <Button asChild variant="outline" size="sm">
          <Link href="/settings/apps/weldsuite">{t.weldsuiteHome.empty.cta}</Link>
        </Button>
      </div>
    );
  }

  if (filled.length === 0) {
    return (
      <div className="flex min-h-[360px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 px-6 py-8 text-center">
        <h3 className="mb-1.5 text-[15px] font-semibold text-foreground">{t.weldsuiteHome.empty.title}</h3>
        <p className="mb-5 max-w-[340px] text-sm leading-relaxed text-muted-foreground">
          {t.weldsuiteHome.empty.description}
        </p>
        <Button asChild size="sm">
          <Link href="/settings/apps/weldsuite">{t.weldsuiteHome.empty.cta}</Link>
        </Button>
      </div>
    );
  }

  // Each widget is titled and links to its app; one control leads back to the widget settings (TASK-1427).
  return (
    <div className="flex flex-col gap-4">
      {filled.map((slot, i) => {
        const def = HOME_WIDGETS[slot.widgetId];
        if (!def) return null;
        const Render = def.HomeRender;
        const title = t.weldsuiteHome.widgets[slot.widgetId].title;
        const appPath = appPathOf(def.module);
        return (
          <section key={`${i}-${slot.widgetId}`} aria-label={title} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <AppIcon icon={widgetAppIcon(def.module)} className="h-4 w-4 shrink-0" />
              {appPath ? (
                <Link
                  href={appPath}
                  title={format(t.weldsuiteHome.page.openApp, { app: t.weldsuiteHome.groups[def.module] })}
                  className="text-sm font-medium text-foreground hover:underline underline-offset-2"
                >
                  {title}
                </Link>
              ) : (
                <h2 className="text-sm font-medium text-foreground">{title}</h2>
              )}
              {i === 0 && (
                <Button asChild variant="ghost" size="sm" className="ml-auto h-7 px-2 text-xs text-muted-foreground">
                  <Link href="/settings/apps/weldsuite">
                    <Settings2 className="h-3.5 w-3.5" />
                    {t.weldsuiteHome.page.customizeWidgets}
                  </Link>
                </Button>
              )}
            </div>
            <Render settings={slot.settings as never} />
          </section>
        );
      })}
    </div>
  );
}

export default function HomePage() {
  const { t } = useI18n();
  const tp = t.weldsuiteHome.page;
  const { user } = useUser();
  const navigate = useNavigate();
  const router = useRouter();
  const firstName = user?.firstName || user?.fullName?.split(' ')[0] || tp.fallbackName;
  const greeting = (() => {
    const hour = new Date().getHours();
    if (hour < 12) return tp.greetingMorning;
    if (hour < 18) return tp.greetingAfternoon;
    return tp.greetingEvening;
  })();

  const [input, setInput] = useState('');
  // Edition flags (4.F3): the agent composer needs the agent module and its AI.
  const agentOffered = isModuleOffered('agent') && isFeatureAvailable('assistant-ai');

  const { data: prefs } = useUserPreferences();
  const showsReady = isReadyOffered() && !!prefs && prefs.uiPreferences?.homeReady !== false;
  const ready = useReadyItems(showsReady);
  // Only once it is known that nothing is ready, so the questions never flash by.
  const questions = useAskSuggestions(showsReady && !ready.isLoading && ready.items.length === 0);

  // The suggestion buttons always sit just above the input. We size the
  // spacer between the widgets and the suggestions so that:
  //  - when everything fits, the suggestions are pinned in view (default look);
  //  - when it doesn't fit, the spacer pushes the suggestions to exactly the
  //    bottom fold, so they're hidden until a smooth scroll brings them up to
  //    rest cleanly above the input — never cut off or cramped.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const widgetsRef = useRef<HTMLDivElement | null>(null);
  const suggestionsRef = useRef<HTMLDivElement | null>(null);
  const suggestionsHeightRef = useRef(0);
  const [spacerHeight, setSpacerHeight] = useState(12);

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const widgets = widgetsRef.current;
    if (!scroll || !widgets) return;

    const GAP = 12; // minimum gap between the widgets and the suggestions

    const recompute = () => {
      if (suggestionsRef.current) {
        suggestionsHeightRef.current = suggestionsRef.current.offsetHeight;
      }
      const styles = getComputedStyle(scroll);
      const padding = Number.parseFloat(styles.paddingTop) + Number.parseFloat(styles.paddingBottom);
      const available = scroll.clientHeight - padding;
      const widgetsH = widgets.offsetHeight;
      const suggestionsH = suggestionsHeightRef.current;
      const fits = widgetsH + GAP + suggestionsH <= available;
      // Pin in view when it fits; otherwise drop the suggestions to the fold.
      const next = fits ? available - widgetsH - suggestionsH : available - widgetsH;
      setSpacerHeight(Math.max(GAP, next));
    };

    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(scroll);
    ro.observe(widgets);
    return () => ro.disconnect();
  }, [input, questions.length, ready.isLoading]);

  // Load the chat page's chunk up front so the handoff below never waits on it
  // (or flashes the route skeleton) mid-transition.
  useEffect(() => {
    if (!agentOffered) return;
    router.preloadRoute({ to: '/new-chat', search: { prompt: undefined, conversation: undefined } }).catch(() => {});
  }, [router, agentOffered]);

  const startNewChat = (prompt: string) => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    // View transition (off app-wide, see main.tsx) so the composer stays put
    // while the chat page fades in around it — see `.weldagent-composer-vt`.
    navigate({ to: '/new-chat', search: { prompt: trimmed, conversation: undefined }, viewTransition: true });
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 h-full overflow-hidden text-card-foreground">
      <BreadcrumbHeader
        segments={[
          { label: 'WeldSuite', href: '/' },
          { label: tp.breadcrumbHome, href: '/' },
        ]}
      />

      <ModuleContent className="flex flex-col overflow-hidden">
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-6 pt-6 pb-3 flex flex-col">
            <div ref={widgetsRef} className="w-full max-w-3xl mx-auto flex-shrink-0">
              <div className="mb-6">
                <h1 className="text-[29px] font-medium tracking-tight text-foreground">
                  {greeting}, {firstName}
                </h1>
              </div>

              <ReadyList items={ready.items} />
              <AskSuggestions suggestions={questions} onAsk={startNewChat} />
              <HomeWidgetsArea compact={questions.length > 0} />
            </div>

            {/*
              Spacer between the widgets and the suggestions. Its height is
              computed so the suggestions are pinned in view on tall screens and
              pushed to the bottom fold on short ones (revealed by scrolling).
              flex-1 lets it grow to fill any extra space (e.g. while typing).
            */}
            <div className="flex-1" style={{ minHeight: spacerHeight }} />

            {agentOffered && !input.trim() && !ready.isLoading && questions.length === 0 && (
              <div ref={suggestionsRef} className="w-full max-w-3xl mx-auto flex-shrink-0">
                <AgentSuggestions onSelect={startNewChat} />
              </div>
            )}
          </div>

          {agentOffered && (
            <div className="flex-shrink-0 px-6 pb-[13px]">
              {/* Ends level with the message box of the WeldAgent panel beside it (its 12px and border). */}
              <div className="w-full max-w-3xl mx-auto weldagent-composer-vt">
                {/* Stacked, like every other WeldAgent composer (panel, agent chat). */}
                <AgentChatInput value={input} onChange={setInput} onSubmit={startNewChat} autoFocus variant="stacked" />
              </div>
            </div>
          )}
        </div>
      </ModuleContent>
    </div>
  );
}
