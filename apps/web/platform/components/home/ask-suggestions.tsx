import { normalizeAppCode } from '@weldsuite/permissions';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { AppIcon } from '@/components/app-icon';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { isAppOffered } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';

/** What can be asked, with the app it reads and what the person needs for an answer. */
const SUGGESTIONS = [
  { id: 'costs', app: 'weldbooks', needs: ['weldbooks:bills:read', 'weldsheets:sheets:create'] },
  { id: 'owed', app: 'weldbooks', needs: ['weldbooks:invoices:read'] },
  { id: 'tickets', app: 'welddesk', needs: ['welddesk:tickets:read'] },
  { id: 'late', app: 'weldflow', needs: ['weldflow:tasks:read'] },
  { id: 'deals', app: 'weldcrm', needs: ['weldcrm:opportunities:read'] },
] as const;

/** Anyone can ask this; it fills the last place of a row. */
const TODAY = { id: 'today', app: 'weldcalendar' } as const;

type SuggestionId = (typeof SUGGESTIONS)[number]['id'] | typeof TODAY.id;

/** Two rows of two. */
const MOST = 4;

export interface AskSuggestion {
  id: SuggestionId;
  app: string;
}

/** The questions this person can get an answer to: in apps the workspace has, about records they may read. */
export function useAskSuggestions(enabled: boolean): AskSuggestion[] {
  const { data: installed } = useInstalledApps();
  const permissions = usePermissionsMaybe();
  if (!enabled || !permissions) return [];
  const apps = new Set((installed ?? []).map(({ appCode }) => normalizeAppCode(appCode) ?? appCode));
  const found: AskSuggestion[] = SUGGESTIONS.filter(
    ({ app, needs }) => apps.has(app) && isAppOffered(app) && needs.every((key) => permissions.can(key)),
  ).slice(0, MOST);
  return found.length % 2 === 0 ? found : [...found, TODAY];
}

/** In the place of "Ready for you" while nothing is ready: questions that get something made. */
export function AskSuggestions({
  suggestions,
  onAsk,
}: Readonly<{ suggestions: readonly AskSuggestion[]; onAsk: (prompt: string) => void }>) {
  const t = useI18n().t.weldsuiteHome.ask;
  if (suggestions.length === 0) return null;
  return (
    <section aria-labelledby="home-ask" className="mb-6" data-testid="home-ask">
      <h2 id="home-ask" className="mb-2 flex items-center gap-2 text-sm font-medium">
        <span aria-hidden="true">
          <AppIcon icon="weldagent" className="size-4" />
        </span>
        {t.title}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {suggestions.map(({ id, app }) => (
          <li key={id} className="flex">
            <button
              type="button"
              onClick={() => onAsk(t.items[id].prompt)}
              className="flex w-full items-start gap-3 rounded-2xl border bg-card p-4 text-left text-card-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden="true" className="mt-0.5 shrink-0">
                <AppIcon icon={app} className="size-6" />
              </span>
              <span className="min-w-0">
                <span className="block text-[15px] font-medium leading-snug">{t.items[id].title}</span>
                <span className="mt-1 block text-[13px] leading-normal text-muted-foreground">
                  {t.items[id].description}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
