/**
 * "For work" or "For myself": asked at sign-up and when someone adds a
 * workspace, once a plan for private people is on sale. With it, which apps a
 * workspace for private use offers.
 */
import { useId } from "react";
import { Check } from "lucide-react";
import { getTranslations } from "@/lib/i18n";
import { resolveAppCode } from "@/lib/apps/app-registry";
import { cn } from "@/lib/utils";
import type { PersonalOffer } from "./onboarding-setup";

/** Who the workspace is for. */
export type OnboardingAudience = "work" | "personal";

/** The apps at least one plan for private people includes. */
export function personalApps<App extends { code: string }>(apps: App[], offer: PersonalOffer): App[] {
  return apps.filter((app) => offer.apps?.includes(resolveAppCode(app.code)) ?? true);
}

/** The codes to preselect among those: the apps every such plan includes. */
export function personalStartingApps(apps: { code: string }[], offer: PersonalOffer): string[] {
  return apps
    .filter((app) => offer.defaultApps?.includes(resolveAppCode(app.code)) ?? true)
    .map((app) => app.code);
}

export function AudienceChoice({
  audience,
  onAudience,
  disabled = false,
  legend,
  labelledBy,
}: Readonly<{
  audience: OnboardingAudience | null;
  onAudience: (audience: OnboardingAudience) => void;
  disabled?: boolean;
  /** The question, where no heading asks it already. */
  legend?: string;
  /** The id of the heading that asks it. */
  labelledBy?: string;
}>) {
  const id = useId();
  const copy = getTranslations("common").onboarding.audienceStep;
  const choices = [
    { id: "work", name: copy.work, description: copy.workDescription },
    { id: "personal", name: copy.personal, description: copy.personalDescription },
  ] as const;

  return (
    <fieldset className="space-y-3" aria-labelledby={labelledBy} disabled={disabled}>
      {legend && <legend className="mb-2 text-sm font-medium leading-none">{legend}</legend>}
      {choices.map((choice) => (
        <label
          key={choice.id}
          data-testid={`onboarding-audience-${choice.id}`}
          className={cn(
            "flex cursor-pointer items-center justify-between gap-4 rounded-xl border p-4 transition-colors has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
            audience === choice.id ? "border-primary bg-primary/5" : "hover:bg-muted/50",
          )}
        >
          <input
            type="radio"
            name={`audience${id}`}
            value={choice.id}
            checked={audience === choice.id}
            onChange={() => onAudience(choice.id)}
            aria-describedby={`${id}-${choice.id}`}
            aria-label={choice.name}
            required
            className="sr-only"
          />
          <span>
            <span className="block text-sm font-medium">{choice.name}</span>
            <span id={`${id}-${choice.id}`} className="mt-1 block text-sm text-muted-foreground">
              {choice.description}
            </span>
          </span>
          <Check
            aria-hidden="true"
            className={cn("size-4 shrink-0", audience === choice.id ? "opacity-100" : "opacity-0")}
          />
        </label>
      ))}
    </fieldset>
  );
}
