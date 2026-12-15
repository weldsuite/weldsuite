import { Check } from "lucide-react";
import { CalendarLogoIcon } from "@/components/calendar-logo-icon";
import { getTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  getAppIcon,
  getAppLogo,
  getAppLucideIcon,
  getAppName,
  resolveAppCode,
} from "@/lib/apps/app-registry";
import type { AppDefinition } from "./onboarding-setup";

/**
 * The groups the picker shows, keyed by product name so a catalog that still
 * serves legacy codes (`crm`, `wms`) lands right. Names come from
 * `onboarding.appGroups` in the locale files; an app no group lists goes
 * into `other`.
 */
const APP_GROUPS: { id: string; names: string[] }[] = [
  { id: "sales", names: ["WeldCRM", "WeldDesk", "WeldKnow", "WeldData", "WeldReach"] },
  { id: "marketing", names: ["WeldBound", "WeldSocial", "WeldAds", "WeldForms", "WeldPanel"] },
  { id: "communication", names: ["WeldMail", "WeldChat", "WeldMeet", "WeldCall", "WeldCalendar"] },
  { id: "work", names: ["WeldFlow", "WeldDocs", "WeldSheets", "WeldSlides", "WeldBoard", "WeldDrive", "WeldSign"] },
  { id: "finance", names: ["WeldBooks", "WeldHR", "WeldStash", "WeldCommerce"] },
  { id: "tech", names: ["WeldConnect", "WeldHost", "WeldPass", "WeldMerge", "WeldAgent"] },
];

const nameOf = (app: AppDefinition) => getAppName(app.code, app.name);

/** The catalog in its groups, in the groups' order; empty groups left out. */
function groupApps(apps: AppDefinition[]) {
  const listed = new Set(APP_GROUPS.flatMap((group) => group.names));
  const groups = APP_GROUPS.map((group) => ({
    id: group.id,
    apps: group.names
      .map((name) => apps.find((app) => nameOf(app) === name))
      .filter((app): app is AppDefinition => Boolean(app)),
  }));
  groups.push({ id: "other", apps: apps.filter((app) => !listed.has(nameOf(app))) });
  return groups.filter((group) => group.apps.length > 0);
}

/** The app's current logo, as the app rail shows it (WeldCalendar shows today's date). */
export function AppLogo({ code, className }: Readonly<{ code: string; className?: string }>) {
  if (resolveAppCode(code) === "weldcalendar") return <CalendarLogoIcon className={className} />;
  const src = getAppLogo(code, "light") ?? getAppIcon(code);
  if (src) return <img src={src} alt="" className={cn("object-contain", className)} />;
  // No logo yet (WeldAds): the same Lucide icon the app rail shows.
  const Icon = getAppLucideIcon(code);
  return <Icon className={cn("text-muted-foreground", className)} />;
}

/** The apps to start with, as checkboxes in groups by kind of work. */
export function AppPicker({
  apps,
  selectedApps,
  onToggle,
}: Readonly<{
  apps: AppDefinition[];
  selectedApps: string[];
  onToggle: (code: string) => void;
}>) {
  const groupNames =
    (getTranslations("onboarding") as unknown as { appGroups?: Record<string, string> }).appGroups ?? {};

  return (
    <div className="max-h-[400px] space-y-5 overflow-y-auto pr-1">
      {groupApps(apps).map((group) => (
        <fieldset key={group.id}>
          <legend className="mb-2 text-xs font-medium text-muted-foreground">
            {groupNames[group.id] ?? group.id}
          </legend>
          <div className="flex flex-wrap gap-2">
            {group.apps.map((app) => {
              const selected = selectedApps.includes(app.code);
              return (
                <label
                  key={app.code}
                  data-testid="onboarding-app-btn"
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                    selected ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                  )}
                >
                  <input
                    type="checkbox"
                    name="selectedApps"
                    value={app.code}
                    checked={selected}
                    onChange={() => onToggle(app.code)}
                    className="sr-only"
                  />
                  <AppLogo code={app.code} className="size-[18px]" />
                  {nameOf(app)}
                  {selected && <Check aria-hidden="true" className="size-3.5" />}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
