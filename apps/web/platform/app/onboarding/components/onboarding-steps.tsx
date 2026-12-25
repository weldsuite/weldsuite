import { createContext, useContext, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { motion } from "framer-motion";
import { Check, ChevronLeft, ChevronsUpDown, Info, Loader2, Plus } from "lucide-react";
import { Button } from "@weldsuite/ui/components/button";
import { Input } from "@weldsuite/ui/components/input";
import { Label } from "@weldsuite/ui/components/label";
import { Switch } from "@weldsuite/ui/components/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@weldsuite/ui/components/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@weldsuite/ui/components/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@weldsuite/ui/components/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@weldsuite/ui/components/command";
import { getLocale } from "@weldsuite/i18n";
import { getTranslations } from "@/lib/i18n";
import { isFeatureAvailable } from "@/lib/edition";
import { cn } from "@/lib/utils";
import { PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL } from "@/lib/constants/legal";
import { COUNTRIES, localizedCountries } from "@/lib/constants/countries";
import { isHiddenFromOnboarding, resolveAppCode } from "@/lib/apps/app-registry";
import {
  NEON_REGIONS,
  ORGANIZATION_SIZES,
  ROLES,
  getDefaultRegionForCountry,
} from "../types";
import {
  pickDefaultApps,
  type AppDefinition,
  type OnboardingSetupProps,
  type PersonalOffer,
  type WorkspaceSetupData,
} from "./onboarding-setup";
import { shrinkPicture } from "../profile-picture";
import { AppLogo, AppPicker } from "./onboarding-app-picker";

/** Who the workspace is for. */
export type OnboardingAudience = "work" | "personal";

/** What the steps collect, on top of the workspace itself. */
export interface OnboardingStepsData extends WorkspaceSetupData {
  firstName: string;
  lastName: string;
  /** A new profile picture as a data URL, or null to keep the account's. */
  picture: string | null;
  productUpdates: boolean;
  /** Not asked, and left out, for private use. */
  organizationSize?: string;
  referralSource: string;
  /** Not asked, and left out, for private use. */
  role?: string;
  /** Left out where only work is offered. */
  audience?: OnboardingAudience;
}

export interface OnboardingStepsProps
  extends Omit<OnboardingSetupProps, "onSubmit"> {
  onSubmit: (data: OnboardingStepsData) => void;
  /**
   * What private people can sign up for. Given, the setup first asks "For
   * work" or "For myself"; without it, it is for work.
   */
  personalOffer?: PersonalOffer | null;
  /** With `personalOffer`: it isn't asked, this workspace is for themselves. */
  onlyPersonal?: boolean;
  /**
   * The step to open on: 0 profile, 1 workspace, 2 role, 3 apps; the design
   * previews show each one. Without it, the first step.
   */
  initialStep?: number;
  /**
   * Answers to start from instead of the account's, e.g. after the partner
   * screen sent the person back to change their country.
   */
  initialAnswers?: OnboardingStepsData;
}

type StepId = "audience" | "profile" | "workspace" | "role" | "apps";
const WORK_STEPS: StepId[] = ["profile", "workspace", "role", "apps"];
const PERSONAL_STEPS: StepId[] = ["profile", "workspace", "apps"];

/** Where the shown step is in the steps, for its "2/4". */
const StepPosition = createContext({ index: 0, total: WORK_STEPS.length });

/** Each step's heading, focused when the form moves to that step. */
const STEP_TITLE_ID = "onboarding-step-title";

/**
 * The workspace setup: profile, workspace, role and apps, with a
 * drawing of the workspace on the right that fills in as you go. Shared by
 * signup and the design preview; this view never calls live APIs. Where plans
 * for private people are on sale it starts with who the workspace is for, and
 * asks a private person nothing about a company or a role.
 */
export function OnboardingSteps({
  initialUserInfo,
  initialOrgInfo,
  availableApps,
  detectedCountry,
  defaultRegion,
  onSubmit,
  isSubmitting = false,
  error,
  initialStep,
  initialAnswers,
  personalOffer = null,
  onlyPersonal = false,
}: Readonly<OnboardingStepsProps>) {
  const t = getTranslations("common");
  const [audience, setAudience] = useState<OnboardingAudience | null>(
    initialAnswers?.audience ?? (onlyPersonal ? "personal" : null),
  );
  const asksAudience = personalOffer !== null && !onlyPersonal;
  const isPersonal = personalOffer !== null && audience === "personal";
  const flow = isPersonal ? PERSONAL_STEPS : WORK_STEPS;
  const steps: StepId[] = asksAudience ? ["audience", ...flow] : flow;
  const [step, setStep] = useState<StepId>(() =>
    initialStep === undefined ? steps[0] : (WORK_STEPS[initialStep] ?? steps[0]),
  );

  // Profile
  const [firstName, setFirstName] = useState(initialAnswers?.firstName ?? initialUserInfo.firstName);
  const [lastName, setLastName] = useState(initialAnswers?.lastName ?? initialUserInfo.lastName);
  const [productUpdates, setProductUpdates] = useState(initialAnswers?.productUpdates ?? true);
  const [picture, setPicture] = useState<string | null>(initialAnswers?.picture || initialUserInfo.imageUrl || null);
  const [hasCustomPicture, setHasCustomPicture] = useState(Boolean(initialAnswers?.picture));

  // Workspace
  const [organizationName, setOrganizationName] = useState(
    initialAnswers?.organizationName ?? (initialOrgInfo?.name || ""),
  );
  const [country, setCountry] = useState(() => {
    const start = initialAnswers?.country ?? detectedCountry;
    return COUNTRIES.some((item) => item.code === start) ? start : "NL";
  });
  const [region, setRegion] = useState(() => {
    const start = initialAnswers?.region ?? defaultRegion;
    return NEON_REGIONS.some((item) => item.id === start) ? start : getDefaultRegionForCountry(country);
  });
  const [hasCustomRegion, setHasCustomRegion] = useState(false);
  const [organizationSize, setOrganizationSize] = useState(initialAnswers?.organizationSize ?? "");
  const [referralSource, setReferralSource] = useState(initialAnswers?.referralSource ?? "");

  // Role
  const [role, setRole] = useState(initialAnswers?.role ?? "");

  // Apps: `null` until the user touches the picker, because the catalog
  // arrives from a query and a default frozen in state would select nothing.
  // A private person picks from the apps their plans include.
  const inPersonalPlans = (code: string) => personalOffer?.apps?.includes(resolveAppCode(code)) ?? true;
  const visibleApps = availableApps.filter(
    (app) => !isHiddenFromOnboarding(app.code) && (!isPersonal || inPersonalPlans(app.code)),
  );
  const [appSelection, setAppSelection] = useState<string[] | null>(initialAnswers?.selectedApps ?? null);
  const startingApps = isPersonal
    ? visibleApps
        .filter((app) => personalOffer.defaultApps?.includes(resolveAppCode(app.code)) ?? true)
        .map((app) => app.code)
    : pickDefaultApps(visibleApps);
  const selectedApps = appSelection ?? startingApps;

  // A Kubernetes edition (EU, self-hosted) has one location: only the country is asked.
  const regionsOffered = isFeatureAvailable("data-regions");

  const index = steps.indexOf(step);
  const next = () => setStep(steps[Math.min(index + 1, steps.length - 1)]);
  const back = () => setStep(steps[Math.max(index - 1, 0)]);
  const fullName = [firstName.trim(), lastName.trim()].filter(Boolean).join(" ");

  // The steps swap in place, so take keyboard and screen reader users to the
  // new step's heading (not on first load: nothing moved yet).
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    document.getElementById(STEP_TITLE_ID)?.focus();
  }, [step]);

  function submit() {
    if (isSubmitting) return;
    onSubmit({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      picture: hasCustomPicture ? picture : null,
      productUpdates,
      // A private person needn't name anything: the workspace gets their own name.
      organizationName: organizationName.trim() || (isPersonal ? fullName : ""),
      country,
      ...(regionsOffered ? { region } : {}),
      ...(isPersonal ? {} : { organizationSize, role }),
      referralSource: referralSource.trim(),
      selectedApps,
      ...(personalOffer ? { audience: isPersonal ? ("personal" as const) : ("work" as const) } : {}),
    });
  }

  return (
    <section className="flex min-h-screen flex-col">
      <div className="flex justify-center py-6">
        <img src="/assets/images/weldsuite/logo-horizontal-light.png" alt="WeldSuite" className="h-8 dark:hidden" />
        <img
          src="/assets/images/weldsuite/logo-horizontal-dark.png"
          alt="WeldSuite"
          className="hidden h-8 dark:block"
        />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center py-6 md:py-10">
        <div className="container flex flex-col items-center justify-center gap-8">
          {error && (
            <p
              role="alert"
              className="w-full max-w-4xl rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-center text-sm text-destructive"
            >
              {error}
            </p>
          )}

          <div className="flex w-full max-w-6xl flex-col-reverse gap-10 sm:rounded-2xl sm:border md:min-h-[40dvh] md:flex-row md:gap-0 lg:rounded-3xl">
            <StepPosition.Provider value={{ index, total: steps.length }}>
              {step === "audience" && (
                <AudienceStep
                  audience={audience}
                  onAudience={(chosen) => {
                    setAudience(chosen);
                    // The other kind of workspace offers other apps.
                    if (chosen !== audience) setAppSelection(null);
                  }}
                  onNext={next}
                />
              )}
              {step === "profile" && (
                <ProfileStep
                  firstName={firstName}
                  lastName={lastName}
                  email={initialUserInfo.email}
                  productUpdates={productUpdates}
                  picture={picture}
                  canRemovePicture={hasCustomPicture}
                  onFirstName={setFirstName}
                  onLastName={setLastName}
                  onProductUpdates={setProductUpdates}
                  onPicture={(file) => {
                    // Shrunk now: it is what gets uploaded once the workspace exists.
                    shrinkPicture(file)
                      .then((dataUrl) => {
                        setPicture(dataUrl);
                        setHasCustomPicture(true);
                      })
                      .catch(() => {
                        // Not an image the browser can read: keep the current picture.
                      });
                  }}
                  onRemovePicture={() => {
                    setPicture(initialUserInfo.imageUrl || null);
                    setHasCustomPicture(false);
                  }}
                  onNext={next}
                  onBack={asksAudience ? back : undefined}
                />
              )}
              {step === "workspace" && (
                <WorkspaceStep
                  personalName={isPersonal ? fullName : null}
                  organizationName={organizationName}
                  country={country}
                  region={region}
                  regionsOffered={regionsOffered}
                  organizationSize={organizationSize}
                  referralSource={referralSource}
                  onOrganizationName={setOrganizationName}
                  onCountry={(code) => {
                    setCountry(code);
                    if (!hasCustomRegion) setRegion(getDefaultRegionForCountry(code));
                  }}
                  onRegion={(id) => {
                    setRegion(id);
                    setHasCustomRegion(true);
                  }}
                  onOrganizationSize={setOrganizationSize}
                  onReferralSource={setReferralSource}
                  onNext={next}
                  onBack={back}
                />
              )}
              {step === "role" && <RoleStep role={role} onRole={setRole} onNext={next} onBack={back} />}
              {step === "apps" && (
                <AppsStep
                  apps={visibleApps}
                  selectedApps={selectedApps}
                  onToggle={(code) =>
                    setAppSelection(
                      selectedApps.includes(code)
                        ? selectedApps.filter((item) => item !== code)
                        : [...selectedApps, code],
                    )
                  }
                  onSubmit={submit}
                  onBack={back}
                  isSubmitting={isSubmitting}
                />
              )}
            </StepPosition.Provider>

            {/* One drawing for every step, so it can zoom between them. */}
            <div className="hidden w-1/2 items-center justify-end overflow-hidden border-l bg-muted/50 py-8 pl-20 sm:rounded-r-2xl md:py-12 lg:flex lg:rounded-r-3xl">
              <WorkspaceDrawing
                zoomedIn={step === "workspace"}
                title={organizationName || (isPersonal ? fullName : "")}
                userName={[firstName, lastName].filter(Boolean).join(" ")}
                userEmail={initialUserInfo.email}
                userImage={picture}
                apps={selectedApps
                  .map((code) => visibleApps.find((app) => app.code === code))
                  .filter((app): app is AppDefinition => Boolean(app))}
              />
            </div>
          </div>
        </div>
      </div>

      <footer className="flex items-center justify-center gap-4 py-6 text-xs text-muted-foreground">
        <span>&copy; {new Date().getFullYear()} WeldSuite</span>
        <span aria-hidden="true" className="text-muted-foreground/50">
          |
        </span>
        <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer" className="hover:underline">
          {t.onboarding.footer.privacyPolicy}
        </a>
        <span aria-hidden="true" className="text-muted-foreground/50">
          |
        </span>
        <a href={TERMS_OF_SERVICE_URL} target="_blank" rel="noopener noreferrer" className="hover:underline">
          {t.onboarding.footer.termsOfService}
        </a>
      </footer>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

function StepColumn({
  title,
  onBack,
  children,
}: Readonly<{ title: string; onBack?: () => void; children: ReactNode }>) {
  const t = getTranslations("common");
  const { index, total } = useContext(StepPosition);
  return (
    <div className="flex w-full justify-center px-6 py-8 sm:px-10 md:w-1/2 md:py-12 lg:px-16">
      <div className="flex h-full w-full max-w-md shrink-0 flex-col gap-6 md:min-h-[520px]">
        <div className="relative">
          {onBack && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label={t.actions.back}
              className="absolute top-1/2 right-full -translate-x-1/2 -translate-y-1/2"
            >
              <ChevronLeft className="size-4" />
            </Button>
          )}
          <p className="text-sm font-medium text-muted-foreground">
            {index + 1}/{total}
          </p>
          <h1
            id={STEP_TITLE_ID}
            tabIndex={-1}
            className="mt-2 text-2xl font-semibold tracking-tight focus:outline-none md:whitespace-nowrap"
          >
            {title}
          </h1>
        </div>
        {children}
      </div>
    </div>
  );
}

/** One choice of a single-choice question, drawn as a chip: a radio button underneath. */
function ChoiceChip({
  name,
  value,
  selected,
  onSelect,
  children,
  testId,
}: Readonly<{
  name: string;
  value: string;
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
  testId: string;
}>) {
  return (
    <label
      data-testid={testId}
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
        selected ? "border-primary bg-primary/5" : "hover:bg-muted/50",
      )}
    >
      <input type="radio" name={name} value={value} checked={selected} onChange={onSelect} className="sr-only" />
      {children}
      {selected && <Check aria-hidden="true" className="size-3.5" />}
    </label>
  );
}

// ---------------------------------------------------------------------------
// First, where private people can sign up: who it is for
// ---------------------------------------------------------------------------

function AudienceStep({
  audience,
  onAudience,
  onNext,
}: Readonly<{
  audience: OnboardingAudience | null;
  onAudience: (audience: OnboardingAudience) => void;
  onNext: () => void;
}>) {
  const copy = getTranslations("common").onboarding.audienceStep;
  const choices = [
    { id: "work", name: copy.work, description: copy.workDescription },
    { id: "personal", name: copy.personal, description: copy.personalDescription },
  ] as const;

  return (
    <StepColumn title={copy.title}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (audience) onNext();
        }}
        className="flex h-full flex-col justify-between gap-8 py-4"
      >
        <fieldset className="space-y-3" aria-labelledby={STEP_TITLE_ID}>
          {choices.map((choice) => (
            <label
              key={choice.id}
              data-testid={`onboarding-audience-${choice.id}`}
              className={cn(
                "flex cursor-pointer items-center justify-between gap-4 rounded-xl border p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                audience === choice.id ? "border-primary bg-primary/5" : "hover:bg-muted/50",
              )}
            >
              <input
                type="radio"
                name="audience"
                value={choice.id}
                checked={audience === choice.id}
                onChange={() => onAudience(choice.id)}
                aria-describedby={`audience-${choice.id}`}
                aria-label={choice.name}
                className="sr-only"
              />
              <span>
                <span className="block text-sm font-medium">{choice.name}</span>
                <span id={`audience-${choice.id}`} className="mt-1 block text-sm text-muted-foreground">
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
        <Button type="submit" disabled={!audience} className="w-full" data-testid="onboarding-continue-btn">
          {copy.continue}
        </Button>
      </form>
    </StepColumn>
  );
}

// ---------------------------------------------------------------------------
// Step 1: profile
// ---------------------------------------------------------------------------

function ProfileStep({
  firstName,
  lastName,
  email,
  productUpdates,
  picture,
  canRemovePicture,
  onFirstName,
  onLastName,
  onProductUpdates,
  onPicture,
  onRemovePicture,
  onNext,
  onBack,
}: Readonly<{
  firstName: string;
  lastName: string;
  email: string;
  productUpdates: boolean;
  picture: string | null;
  canRemovePicture: boolean;
  onFirstName: (value: string) => void;
  onLastName: (value: string) => void;
  onProductUpdates: (value: boolean) => void;
  onPicture: (file: File) => void;
  onRemovePicture: () => void;
  onNext: () => void;
  onBack?: () => void;
}>) {
  const copy = getTranslations("common").onboarding.profileStep;
  const fileInput = useRef<HTMLInputElement>(null);
  const canContinue = Boolean(firstName.trim() && lastName.trim());

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onPicture(file);
    event.target.value = "";
  };

  return (
    <StepColumn title={copy.title} onBack={onBack}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canContinue) onNext();
        }}
        className="space-y-6 py-4"
      >
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            aria-label={copy.uploadImage}
            className="flex size-18 shrink-0 items-center justify-center overflow-hidden rounded-3xl border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {picture ? (
              <img src={picture} alt="" className="size-full object-cover" />
            ) : (
              <Plus className="size-5 text-muted-foreground" />
            )}
          </button>
          <div className="space-y-3">
            <div className="flex items-center gap-1.5">
              <Label>{copy.profilePictureLabel}</Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Info className="size-3.5 cursor-help text-muted-foreground" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{copy.profilePictureDescription}</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileInput}
                type="file"
                name="profilePicture"
                className="hidden"
                accept="image/png,image/jpeg,image/gif,image/webp"
                onChange={handleFile}
              />
              <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
                {copy.uploadImage}
              </Button>
              {canRemovePicture && (
                <Button type="button" variant="outline" size="sm" onClick={onRemovePicture}>
                  {copy.remove}
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="firstName">{copy.firstNameLabel}</Label>
            <Input
              id="firstName"
              value={firstName}
              autoComplete="given-name"
              onChange={(event) => onFirstName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="lastName">{copy.lastNameLabel}</Label>
            <Input
              id="lastName"
              value={lastName}
              autoComplete="family-name"
              onChange={(event) => onLastName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">{copy.emailLabel}</Label>
            <Input id="email" value={email} disabled className="bg-muted" />
          </div>
        </div>

        <hr className="border-t" />

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="productUpdates" className="text-sm font-medium">
              {copy.productUpdatesLabel}
            </Label>
            <p className="text-xs text-muted-foreground">{copy.productUpdatesDescription}</p>
          </div>
          <Switch id="productUpdates" checked={productUpdates} onCheckedChange={onProductUpdates} />
        </div>

        <Button type="submit" disabled={!canContinue} className="w-full" data-testid="onboarding-continue-btn">
          {copy.continue}
        </Button>
      </form>
    </StepColumn>
  );
}

// ---------------------------------------------------------------------------
// Step 2: workspace
// ---------------------------------------------------------------------------

function WorkspaceStep({
  personalName,
  organizationName,
  country,
  region,
  regionsOffered,
  organizationSize,
  referralSource,
  onOrganizationName,
  onCountry,
  onRegion,
  onOrganizationSize,
  onReferralSource,
  onNext,
  onBack,
}: Readonly<{
  /** For private use: the person's own name, which the workspace gets unless they type one. */
  personalName: string | null;
  organizationName: string;
  country: string;
  region: string;
  regionsOffered: boolean;
  organizationSize: string;
  referralSource: string;
  onOrganizationName: (value: string) => void;
  onCountry: (code: string) => void;
  onRegion: (id: string) => void;
  onOrganizationSize: (id: string) => void;
  onReferralSource: (value: string) => void;
  onNext: () => void;
  onBack: () => void;
}>) {
  const t = getTranslations("common");
  const copy = t.onboarding.workspaceStep;
  const names = getTranslations("onboarding") as unknown as {
    regions?: Record<string, string>;
    sizes?: Record<string, string>;
  };
  const countries = localizedCountries(getLocale());
  const [countryOpen, setCountryOpen] = useState(false);
  const selectedCountry = countries.find((item) => item.code === country);
  const isPersonal = personalName !== null;
  const companyKnown = Boolean(organizationName.trim() && organizationSize && referralSource.trim());
  const canContinue = Boolean((isPersonal || companyKnown) && country && (!regionsOffered || region));

  return (
    <StepColumn title={copy.title} onBack={onBack}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canContinue) onNext();
        }}
        className="space-y-6 py-4"
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="organizationName">{isPersonal ? copy.personalNameLabel : copy.organizationNameLabel}</Label>
            <Input
              id="organizationName"
              value={organizationName}
              maxLength={255}
              autoComplete={isPersonal ? "off" : "organization"}
              placeholder={personalName ?? t.onboarding.quickStart.namePlaceholder}
              aria-describedby={isPersonal ? "organizationName-hint" : undefined}
              onChange={(event) => onOrganizationName(event.target.value)}
            />
            {isPersonal && (
              <p id="organizationName-hint" className="text-xs text-muted-foreground">
                {copy.personalNameHint}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="country">{copy.countryLabel}</Label>
            <Popover open={countryOpen} onOpenChange={setCountryOpen}>
              <PopoverTrigger asChild>
                <Button
                  id="country"
                  variant="outline"
                  role="combobox"
                  aria-expanded={countryOpen}
                  className="w-full justify-between font-normal"
                  data-testid="onboarding-country-combobox"
                >
                  {selectedCountry ? selectedCountry.name : copy.selectCountry}
                  <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent
                className="w-[var(--radix-popover-trigger-width)] min-w-[var(--radix-popover-trigger-width)] p-0"
                align="start"
              >
                <Command>
                  <CommandInput placeholder={copy.searchCountry} />
                  <CommandList className="max-h-[200px]">
                    <CommandEmpty>{copy.noCountryFound}</CommandEmpty>
                    <CommandGroup>
                      {countries.map((item) => (
                        <CommandItem
                          key={item.code}
                          value={item.name}
                          onSelect={() => {
                            onCountry(item.code);
                            setCountryOpen(false);
                          }}
                          className="flex justify-between"
                        >
                          {item.name}
                          <Check className={cn("size-4", country === item.code ? "opacity-100" : "opacity-0")} />
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>

          {regionsOffered && (
            <div className="space-y-2">
              <Label htmlFor="region">{copy.regionLabel}</Label>
              <Select value={region} onValueChange={onRegion}>
                <SelectTrigger id="region" className="w-full">
                  <SelectValue placeholder={copy.selectRegion} />
                </SelectTrigger>
                <SelectContent>
                  {NEON_REGIONS.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.flag} {names.regions?.[item.id] ?? item.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {!isPersonal && (
            <div className="space-y-2">
              <Label htmlFor="organizationSize">{copy.organizationSizeLabel}</Label>
              <Select value={organizationSize} onValueChange={onOrganizationSize}>
                <SelectTrigger id="organizationSize" className="w-full">
                  <SelectValue placeholder={copy.selectSize} />
                </SelectTrigger>
                <SelectContent>
                  {ORGANIZATION_SIZES.map((id) => (
                    <SelectItem key={id} value={id}>
                      {names.sizes?.[id] ?? id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="referralSource">
              {isPersonal ? copy.referralSourceOptionalLabel : copy.referralSourceLabel}
            </Label>
            <Input
              id="referralSource"
              value={referralSource}
              placeholder={copy.referralSourcePlaceholder}
              onChange={(event) => onReferralSource(event.target.value)}
            />
          </div>
        </div>

        <Button type="submit" disabled={!canContinue} className="w-full" data-testid="onboarding-continue-btn">
          {copy.continue}
        </Button>
      </form>
    </StepColumn>
  );
}

// ---------------------------------------------------------------------------
// Step 3: role
// ---------------------------------------------------------------------------

function RoleStep({
  role,
  onRole,
  onNext,
  onBack,
}: Readonly<{ role: string; onRole: (id: string) => void; onNext: () => void; onBack: () => void }>) {
  const copy = getTranslations("common").onboarding.roleStep;
  const roleNames = (getTranslations("onboarding") as unknown as { roles?: Record<string, string> }).roles ?? {};

  return (
    <StepColumn title={copy.title} onBack={onBack}>
      <div className="flex h-full flex-col justify-between pb-4">
        <div className="space-y-6">
          <div className="-mt-2 space-y-2 text-sm">
            <p>{copy.intro1}</p>
            <p>{copy.intro2}</p>
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{copy.roleQuestion}</legend>
            <div className="flex flex-wrap items-center gap-2">
              {ROLES.map((id) => (
                <ChoiceChip
                  key={id}
                  name="role"
                  value={id}
                  selected={role === id}
                  onSelect={() => onRole(id)}
                  testId="onboarding-role-btn"
                >
                  {roleNames[id] ?? id}
                </ChoiceChip>
              ))}
            </div>
          </fieldset>
        </div>
        <Button onClick={onNext} disabled={!role} className="mt-8 w-full" data-testid="onboarding-continue-btn">
          {copy.continue}
        </Button>
      </div>
    </StepColumn>
  );
}

// ---------------------------------------------------------------------------
// Step 4: apps
// ---------------------------------------------------------------------------

function AppsStep({
  apps,
  selectedApps,
  onToggle,
  onSubmit,
  onBack,
  isSubmitting,
}: Readonly<{
  apps: AppDefinition[];
  selectedApps: string[];
  onToggle: (code: string) => void;
  onSubmit: () => void;
  onBack: () => void;
  isSubmitting: boolean;
}>) {
  const t = getTranslations("common");
  const copy = t.onboarding.appsStep;
  // An empty catalog is a load failure, not a choice: don't block on it.
  const canSubmit = apps.length === 0 || selectedApps.length > 0;
  const countTemplate = selectedApps.length === 1 ? copy.appsSelected : copy.appsSelectedPlural;

  return (
    <StepColumn title={copy.title} onBack={onBack}>
      <div className="flex h-full flex-col justify-between pb-4">
        <div className="space-y-6">
          <p className="-mt-2 text-sm">{copy.description}</p>
          <AppPicker apps={apps} selectedApps={selectedApps} onToggle={onToggle} />
          {apps.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.onboarding.quickStart.appsUnavailable}</p>
          ) : (
            selectedApps.length > 0 && (
              <p className="font-mono text-xs text-muted-foreground">
                {countTemplate.replace("{count}", String(selectedApps.length))}
              </p>
            )
          )}
        </div>
        <Button
          onClick={onSubmit}
          disabled={isSubmitting || !canSubmit}
          className="mt-8 w-full"
          data-testid="onboarding-get-started-btn"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="mr-0.5 size-4 animate-spin" />
              {copy.settingUp}
            </>
          ) : (
            copy.getStarted
          )}
        </Button>
      </div>
    </StepColumn>
  );
}

// ---------------------------------------------------------------------------
// The drawing of the workspace
// ---------------------------------------------------------------------------

/** Decorative: a sketch of the app with the chosen name, person and apps. */
function WorkspaceDrawing({
  zoomedIn,
  title,
  userName,
  userEmail,
  userImage,
  apps,
}: Readonly<{
  zoomedIn: boolean;
  title: string;
  userName: string;
  userEmail: string;
  userImage: string | null;
  apps: AppDefinition[];
}>) {
  return (
    <motion.div
      aria-hidden="true"
      style={{ transformOrigin: "-20% -10%" }}
      animate={{ scale: zoomedIn ? 1.3 : 1 }}
      transition={{ type: "spring", stiffness: 300, damping: 40 }}
      className="flex h-[91%] w-[510px] overflow-hidden rounded-l-xl border border-r-0 border-border/50 bg-background shadow-[0_0_30px_rgba(0,0,0,0.03)]"
    >
      {/* App rail */}
      <div className="flex h-full w-[46px] shrink-0 flex-col items-center gap-1 border-r border-border/50 bg-background py-3">
        {apps.slice(0, 6).map((app) => (
          <div key={app.code} className="flex size-8 items-center justify-center rounded-lg">
            <AppLogo code={app.code} className="size-6" />
          </div>
        ))}
        {apps.length < 4 &&
          Array.from({ length: 4 - apps.length }, (_, index) => (
            <div key={`placeholder-${index}`} className="flex size-8 items-center justify-center rounded-lg">
              <div className="size-7 rounded-md bg-muted/50" />
            </div>
          ))}
        <div className="flex-1" />
        <div className="flex size-8 items-center justify-center rounded-lg border border-dashed border-muted-foreground/20">
          <Plus className="size-3 text-muted-foreground/30" />
        </div>
      </div>

      {/* Sidebar */}
      <div className="flex h-full w-[195px] shrink-0 flex-col overflow-hidden border-r border-border/50 bg-muted/30">
        <div className="flex items-center gap-2 p-4">
          <div className="size-5 shrink-0 rounded bg-muted" />
          {title.trim() ? (
            <p className="truncate text-xs font-medium text-muted-foreground/70">{title}</p>
          ) : (
            <div className="h-3 w-20 rounded bg-muted/60" />
          )}
        </div>
        <div className="space-y-1 px-3">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={`tab-${index}`} className="flex h-8 items-center gap-2 rounded-md px-2">
              <div className="size-4 rounded bg-muted/50" />
              <div className="h-3 flex-1 rounded bg-muted/30" />
            </div>
          ))}
        </div>
        <div className="px-5 pt-4 pb-2">
          <div className="h-2.5 w-10 rounded bg-muted/40" />
        </div>
        <div className="space-y-1 px-3">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={`tab-2-${index}`} className="flex h-8 items-center gap-2 rounded-md px-2">
              <div className="size-4 rounded bg-muted/60" />
              <div className="h-3 flex-1 rounded bg-muted/40" />
            </div>
          ))}
        </div>
        <div className="flex-1" />
        <div className="flex items-center gap-2 border-t border-muted/30 p-3">
          <div className="flex size-6 items-center justify-center overflow-hidden rounded-md bg-primary/40 text-[10px] font-medium text-primary-foreground/70">
            {userImage ? (
              <img src={userImage} alt="" className="size-full object-cover" />
            ) : (
              userName.charAt(0).toUpperCase()
            )}
          </div>
          <div className="min-w-0 flex-1 translate-y-[2px] -space-y-[1px]">
            {userName ? (
              <p className="truncate text-xs font-medium text-muted-foreground/80">{userName}</p>
            ) : (
              <div className="mb-1 h-2.5 w-16 rounded bg-muted/60" />
            )}
            {userEmail ? (
              <p className="truncate text-[10px] text-muted-foreground/50">{userEmail}</p>
            ) : (
              <div className="h-2 w-24 rounded bg-muted/40" />
            )}
          </div>
          <ChevronLeft className="size-3 rotate-[270deg] text-muted-foreground/40" />
        </div>
      </div>

      {/* Page */}
      <div className="flex flex-1 flex-col p-4">
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <div className="h-7 w-24 rounded-md bg-muted/40" />
            <div className="size-7 rounded-md bg-muted/30" />
          </div>
          <div className="space-y-2">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={`row-${index}`} className="flex items-center gap-3">
                <div className="size-6 rounded bg-muted/30" />
                <div className="h-5 flex-1 rounded bg-muted/20" />
                <div className="h-5 w-16 rounded bg-muted/20" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
