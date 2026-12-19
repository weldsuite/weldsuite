import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AppRecord } from "@weldsuite/app-sdk";
import { useWeldApp } from "@weldsuite/app-sdk/react";
import { messagesFor, type Messages } from "./i18n";
import { FIELD } from "./lib/fields";
import {
  listPersonFields,
  listPlans,
  loadSettings,
  type Plan,
} from "./lib/data";
import type { Units } from "./lib/units";

/** What every screen shares: texts, units, the plans, and app navigation. */
export interface Coach {
  t: Messages;
  locale: string;
  units: Units;
  currency: string;
  plans: AppRecord<Plan>[];
  reloadPlans: () => Promise<void>;
  /** WeldCoach fields this workspace has no definition for (setup not run). */
  missingFields: string[];
  /** Go to an app-relative path (`/clients/abc`). */
  go: (path: string) => void;
  /** Open a platform page (`/weldcrm/people?...`). */
  openPlatform: (path: string) => void;
  toast: (message: string, variant?: "success" | "error") => void;
  confirm: (options: {
    title: string;
    message: string;
    confirmLabel: string;
    destructive?: boolean;
  }) => Promise<boolean>;
}

const CoachContext = createContext<Coach | null>(null);

export function useCoach(): Coach {
  const value = useContext(CoachContext);
  if (!value) throw new Error("useCoach() must be used inside <CoachProvider>");
  return value;
}

export function CoachProvider({ children }: Readonly<{ children: ReactNode }>) {
  const { api, bridge, locale, app } = useWeldApp();
  const t = useMemo(() => messagesFor(locale), [locale]);
  const [units, setUnits] = useState<Units>("metric");
  const [plans, setPlans] = useState<AppRecord<Plan>[]>([]);
  const [missingFields, setMissingFields] = useState<string[]>([]);

  const reloadPlans = useCallback(async () => {
    setPlans(await listPlans(api));
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [settings, fields] = await Promise.all([
        loadSettings(api).catch(() => ({ units: "metric" as const })),
        listPersonFields(api).catch(() => null),
      ]);
      if (cancelled) return;
      setUnits(settings.units);
      if (fields) {
        const known = new Set(fields.map((f) => f.slug));
        setMissingFields(
          Object.values(FIELD).filter((slug) => !known.has(slug)),
        );
      }
    })();
    reloadPlans().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, reloadPlans]);

  const code = app ?? "weldcoach";
  const go = useCallback(
    (path: string) => {
      void bridge.navigate(`/apps/${code}${path === "/" ? "" : path}`);
    },
    [bridge, code],
  );
  const openPlatform = useCallback(
    (path: string) => void bridge.navigate(path),
    [bridge],
  );
  const toast = useCallback(
    (message: string, variant: "success" | "error" = "success") =>
      void bridge.toast(message, variant),
    [bridge],
  );
  const confirm = useCallback(
    async (options: {
      title: string;
      message: string;
      confirmLabel: string;
      destructive?: boolean;
    }) => {
      try {
        return await bridge.confirm({
          title: options.title,
          description: options.message,
          confirmLabel: options.confirmLabel,
          cancelLabel: t.common.cancel,
          destructive: options.destructive ?? false,
        });
      } catch {
        return false;
      }
    },
    [bridge, t],
  );

  const currency = plans.find((p) => p.data.active)?.data.currency ?? "USD";

  const value = useMemo<Coach>(
    () => ({
      t,
      locale,
      units,
      currency,
      plans,
      reloadPlans,
      missingFields,
      go,
      openPlatform,
      toast,
      confirm,
    }),
    [
      t,
      locale,
      units,
      currency,
      plans,
      reloadPlans,
      missingFields,
      go,
      openPlatform,
      toast,
      confirm,
    ],
  );
  return (
    <CoachContext.Provider value={value}>{children}</CoachContext.Provider>
  );
}
