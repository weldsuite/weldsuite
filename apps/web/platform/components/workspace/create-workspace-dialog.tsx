
import * as React from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { useOrganizationList, useUser, workspaceRefOf } from '@/lib/auth';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Button } from '@weldsuite/ui/components/button';
import { Check, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { MultiSelect, type MultiSelectOption } from '@weldsuite/ui/components/multi-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import type { PartnerTerritoryErrorDetails } from '@weldsuite/app-api-client/schemas/partners';
import { TerritoryScreen } from '@/components/partner/territory-screen';
import { COUNTRIES, localizedCountries } from '@/lib/constants/countries';
import { useI18n } from '@/lib/i18n/provider';
import { territoryErrorDetails } from '@/lib/partner/api-errors';
import { detectUserCountry, startingCountry } from '@/app/onboarding/types';
import {
  AudienceChoice,
  personalApps,
  personalStartingApps,
  type OnboardingAudience,
} from '@/app/onboarding/components/audience-choice';
import {
  useDatabaseStatus,
  useCreateWorkspace,
  useFinalizeOnboarding,
  useAvailableApps,
  useRequestCountry,
  useSignUpOptions,
} from '@/hooks/use-onboarding';
import { getAppIcon, getAppName, isHiddenFromOnboarding, resolveAppCode } from '@/lib/apps/app-registry';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import { setPendingOrganization } from '@/lib/pending-organization';
import { workspacePath } from '@/lib/workspace-url';

/** Apps pre-selected when the dialog opens, by canonical code. */
const DEFAULT_SELECTED_APPS: ReadonlySet<string> = new Set(['weldcrm', 'weldflow', 'weldconnect', 'weldmail', 'welddesk']);

type ProvisioningStepStatus = 'pending' | 'in_progress' | 'completed';

interface ProvisioningStep {
  id: string;
  label: string;
  status: ProvisioningStepStatus;
}

const STEP_LABEL_CLASSES: Record<ProvisioningStepStatus, string> = {
  completed: 'text-muted-foreground',
  in_progress: 'text-foreground',
  pending: 'text-muted-foreground/50',
};

function ProvisioningStepIcon({ status }: Readonly<{ status: ProvisioningStepStatus }>) {
  if (status === 'completed') return <Check className="size-4 text-muted-foreground" />;
  if (status === 'in_progress') return <Loader2 className="size-4 animate-spin text-foreground" />;
  return <span className="size-1.5 rounded-full bg-muted-foreground/40" />;
}

function ProvisioningStepRow({ step }: Readonly<{ step: ProvisioningStep }>) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="flex size-4 shrink-0 items-center justify-center">
        <ProvisioningStepIcon status={step.status} />
      </span>
      <span className={STEP_LABEL_CLASSES[step.status]}>{step.label}</span>
    </div>
  );
}

/** What the server or the auth provider says went wrong, if it says anything. */
function createErrorMessage(error: unknown): string | undefined {
  const { errors, message } = (error ?? {}) as {
    errors?: Array<{ longMessage?: string; message?: string }>;
    message?: string;
  };
  return errors?.[0]?.longMessage || errors?.[0]?.message || message || undefined;
}

interface CreateWorkspaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateWorkspaceDialog({ open, onOpenChange }: Readonly<CreateWorkspaceDialogProps>) {
  const t = useTranslations();
  const { language } = useI18n();
  const countryOptions = React.useMemo(() => localizedCountries(language), [language]);
  const [workspaceName, setWorkspaceName] = React.useState('');
  // Where the company is based. Decides whether a partner provides WeldSuite
  // there (then the server answers 409 PARTNER_TERRITORY instead of creating).
  // Until the person picks one, it is where their connection comes from (the
  // server's geo lookup), else the browser's guess.
  const [browserCountry] = React.useState(() => {
    const detected = detectUserCountry();
    return COUNTRIES.some((c) => c.code === detected) ? detected : '';
  });
  const [chosenCountry, setCountry] = React.useState<string | null>(null);
  const { data: requestCountry } = useRequestCountry(open);
  const country = chosenCountry ?? startingCountry(requestCountry, browserCountry);
  const [territory, setTerritory] = React.useState<PartnerTerritoryErrorDetails | null>(null);
  // Asked once a plan for private people is on sale. A workspace can't change
  // from one to the other later, so nothing is preselected.
  const { data: signUpOptions, isLoading: isLoadingOptions } = useSignUpOptions(open);
  const personalOffer = signUpOptions?.personal ?? null;
  const [audience, setAudience] = React.useState<OnboardingAudience | null>(null);
  const isPersonal = personalOffer !== null && audience === 'personal';
  // Left out of the request where only work is offered.
  const audienceInput = personalOffer && audience ? { audience } : {};
  const { user } = useUser();
  // A private person needn't name anything: the workspace gets their own name.
  const ownName = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  const name = workspaceName.trim() || (isPersonal ? ownName : '');
  // Until the person changes them, the default apps for the kind of workspace.
  const [chosenApps, setSelectedApps] = React.useState<string[] | null>(null);
  const [isCreating, setIsCreating] = React.useState(false);
  const [isProvisioning, setIsProvisioning] = React.useState(false);
  const [provisioningPollCount, setProvisioningPollCount] = React.useState(0);
  const finalizationTriggered = React.useRef(false);
  const createdOrgIdRef = React.useRef<string | null>(null);

  const { setActive, userMemberships } = useOrganizationList({
    userMemberships: true,
  });

  /**
   * Open the new workspace by its own URL (FE-013). Its persisted query cache
   * starts empty (one entry per workspace, FE-014), so the reload fetches a
   * fresh workspace list.
   */
  const openNewWorkspace = React.useCallback(() => {
    const orgId = createdOrgIdRef.current;
    window.location.href = orgId ? workspacePath(orgId, '/') : '/';
  }, []);

  const createWorkspaceMutation = useCreateWorkspace();
  const finalizeMutation = useFinalizeOnboarding();
  const { data: dbStatus } = useDatabaseStatus(isProvisioning);
  const { data: availableApps, isLoading: isLoadingApps } = useAvailableApps();

  // Apps the user can pick from (same filter as the onboarding wizard).
  const visibleApps = React.useMemo(() => {
    const apps = (availableApps || []).filter((app) => !isHiddenFromOnboarding(app.code));
    // A private person picks from the apps their plans include.
    return isPersonal && personalOffer ? personalApps(apps, personalOffer) : apps;
  }, [availableApps, isPersonal, personalOffer]);
  const selectedApps = React.useMemo(() => {
    if (chosenApps) return chosenApps;
    if (isPersonal && personalOffer) return personalStartingApps(visibleApps, personalOffer);
    return visibleApps.map((app) => app.code).filter((code) => DEFAULT_SELECTED_APPS.has(resolveAppCode(code)));
  }, [chosenApps, isPersonal, personalOffer, visibleApps]);
  const canCreate =
    Boolean(name) &&
    selectedApps.length > 0 &&
    !isLoadingOptions &&
    (personalOffer === null || audience !== null) &&
    !isCreating;

  // Map available apps to multi-select options (icon + app name).
  const appOptions = React.useMemo<MultiSelectOption[]>(
    () =>
      visibleApps.map((app) => {
        const iconPath = getAppIcon(app.code);
        return {
          value: app.code,
          label: getAppName(app.code, app.name),
          icon: iconPath ? (
            <img src={iconPath} alt="" className="size-4" />
          ) : (
            <LucideDynamicIcon name={app.icon} className="size-4" />
          ),
        };
      }),
    [visibleApps],
  );

  const [provisioningSteps, setProvisioningSteps] = React.useState<ProvisioningStep[]>([
    { id: 'database', label: t('sweep.shared.creatingYourDatabase'), status: 'in_progress' },
    { id: 'security', label: t('sweep.shared.settingUpSecurity'), status: 'pending' },
    { id: 'features', label: t('sweep.shared.enablingFeatures'), status: 'pending' },
  ]);

  // Poll counter for visual step progression
  React.useEffect(() => {
    if (!isProvisioning || provisioningPollCount >= 90) return;
    const timer = setTimeout(() => setProvisioningPollCount((c) => c + 1), 2000);
    return () => clearTimeout(timer);
  }, [isProvisioning, provisioningPollCount]);

  // Simulate step progression based on poll count
  React.useEffect(() => {
    if (!isProvisioning) return;
    setProvisioningSteps((prev) =>
      prev.map((step) => {
        if (step.id === 'database') {
          return { ...step, status: provisioningPollCount > 5 ? 'completed' : 'in_progress' };
        }
        if (step.id === 'security') {
          if (provisioningPollCount > 10) return { ...step, status: 'completed' };
          if (provisioningPollCount > 5) return { ...step, status: 'in_progress' };
          return { ...step, status: 'pending' };
        }
        if (step.id === 'features') {
          if (provisioningPollCount > 10) return { ...step, status: 'in_progress' };
          return { ...step, status: 'pending' };
        }
        return step;
      }),
    );
  }, [isProvisioning, provisioningPollCount]);

  // Handle finalization when DB is ready
  React.useEffect(() => {
    if (!dbStatus?.provisioned || !dbStatus?.migrated || finalizationTriggered.current) return;
    finalizationTriggered.current = true;

    void (async () => {
      try {
        await finalizeMutation.mutateAsync();
      } catch (err) {
        console.error('[Workspace] Error finalizing:', err);
      }

      setProvisioningSteps((prev) =>
        prev.map((step) => ({ ...step, status: 'completed' as const })),
      );

      // Re-assert the new workspace as the active org so the post-reload `/`
      // sees the right orgId (Clerk's session may have drifted during the
      // provisioning wait).
      if (createdOrgIdRef.current && setActive) {
        try {
          await setActive({ organization: createdOrgIdRef.current });
        } catch (err) {
          console.error('[Workspace] Error re-activating org before redirect:', err);
        }
      }

      openNewWorkspace();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbStatus?.provisioned, dbStatus?.migrated]);

  const handleCreate = async () => {
    if (!name) {
      toast.error(t('sweep.shared.pleaseEnterAWorkspaceName'));
      return;
    }

    if (selectedApps.length === 0) {
      toast.error(t('sweep.shared.pleaseSelectAtLeastOneApp'));
      return;
    }

    setIsCreating(true);

    try {
      // Create + provision server-side via the same path as the onboarding wizard
      // (workspace-worker /api/onboard). This installs the selected apps and skips
      // sample data — no client-side org creation, no racy webhook/retry triggers.
      const result = await createWorkspaceMutation.mutateAsync({
        name,
        selectedApps,
        ...(country ? { country } : {}),
        ...audienceInput,
      });

      // The id the auth provider lists the workspace by: in membership mode
      // (WeldID) its `workspaces.id`, so it is found in the list and its
      // URL gets the slug rather than the organization id.
      const createdRef = result?.success ? workspaceRefOf(result) : null;
      if (!createdRef) {
        throw new Error(t('sweep.shared.failedToCreateWorkspace'));
      }

      createdOrgIdRef.current = createdRef;
      // Survive the post-create reload even if Clerk's session still has the
      // previous org (or none). The app shell activates this id on boot.
      setPendingOrganization(createdRef);

      // The org was created via the backend, so Clerk's client membership list
      // is stale until we refetch. setActive is more likely to persist when
      // the new membership is already in that list.
      try {
        await userMemberships?.revalidate?.();
      } catch {
        // Best-effort — setActive below may still succeed, and the pending
        // org stash covers the reload either way.
      }

      // Auto-select the new workspace as the active org right away. Clerk
      // switches in place and this dialog carries on below. An OIDC provider
      // switches with a redirect and comes back to `returnTo`: /onboarding,
      // which shows the new workspace's provisioning and then opens it
      // (`ProvisioningScreen`; the pending org above tells it provisioning
      // already started).
      if (setActive) {
        try {
          await setActive({ organization: createdRef, returnTo: '/onboarding' });
        } catch (err) {
          console.error('[Workspace] Error activating new org (continuing):', err);
        }
      }

      // Instant path: the workspace was provisioned from a warm pre-migrated
      // database slot and is fully usable — skip the provisioning screen and
      // land in the new workspace immediately.
      if (result.ready) {
        try {
          await finalizeMutation.mutateAsync();
        } catch (finalizeErr) {
          console.error('[Workspace] Error finalizing (continuing):', finalizeErr);
        }
        openNewWorkspace();
        return;
      }

      // Slow path (no warm slot available): switch to the provisioning state
      // and poll database-status until the workflow finishes.
      setIsCreating(false);
      setIsProvisioning(true);
      setProvisioningPollCount(0);
      finalizationTriggered.current = false;
      setProvisioningSteps([
        { id: 'database', label: t('sweep.shared.creatingYourDatabase'), status: 'in_progress' },
        { id: 'security', label: t('sweep.shared.settingUpSecurity'), status: 'pending' },
        { id: 'features', label: t('sweep.shared.enablingFeatures'), status: 'pending' },
      ]);
      // Provisioning was already triggered server-side by /api/onboard; the
      // effect below polls database-status and finalizes once it's ready.
    } catch (error: unknown) {
      // A partner serves this country: no workspace was created. Show who to
      // contact instead of an error.
      const territoryDetails = territoryErrorDetails(error);
      if (territoryDetails) {
        setTerritory(territoryDetails);
        setIsCreating(false);
        return;
      }
      const errorMessage = createErrorMessage(error) ?? t('sweep.shared.failedToCreateWorkspace');
      console.error('Failed to create workspace:', error);
      toast.error(errorMessage);
      setIsCreating(false);
    }
  };

  const handleClose = () => {
    if (!isCreating && !isProvisioning) {
      setWorkspaceName('');
      setAudience(null);
      setSelectedApps(null);
      setTerritory(null);
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className={territory ? 'max-h-[92vh] overflow-y-auto sm:max-w-lg' : 'max-h-[92vh] overflow-y-auto sm:max-w-[425px]'} showCloseButton={!isProvisioning} onInteractOutside={(e) => { if (isProvisioning) e.preventDefault(); }}>
        {territory && (
          <>
            <DialogHeader className="sr-only">
              <DialogTitle>{t('sweep.shared.createNewWorkspace')}</DialogTitle>
              <DialogDescription>{t('sweep.shared.createNewWorkspaceDescription')}</DialogDescription>
            </DialogHeader>
            <TerritoryScreen
              details={territory}
              defaultCompany={name}
              selectedApps={selectedApps}
              onBack={() => setTerritory(null)}
              onClose={handleClose}
            />
          </>
        )}
        {!territory && isProvisioning && (
          <>
            <DialogHeader>
              <DialogTitle>{t('sweep.shared.settingUpYourWorkspace')}</DialogTitle>
              <DialogDescription>
                {t('sweep.shared.usuallyTakesLessThanAMinute')}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              {provisioningSteps.map((step) => (
                <ProvisioningStepRow key={step.id} step={step} />
              ))}
            </div>
            {provisioningPollCount >= 90 && (
              <p className="text-xs text-muted-foreground">
                {t('sweep.shared.takingLongerThanExpectedBefore')}{' '}
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="text-foreground underline underline-offset-2 hover:no-underline"
                >
                  {t('sweep.shared.refreshThePage')}
                </button>{' '}
                {t('sweep.shared.takingLongerThanExpectedAfter')}
              </p>
            )}
          </>
        )}
        {!territory && !isProvisioning && (
          <>
            <DialogHeader>
              <DialogTitle>{t('sweep.shared.createNewWorkspace')}</DialogTitle>
              <DialogDescription className="sr-only">
                {t('sweep.shared.createNewWorkspaceDescription')}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              {personalOffer && (
                <AudienceChoice
                  legend={t('common.onboarding.audienceStep.newWorkspaceTitle')}
                  audience={audience}
                  onAudience={(chosen) => {
                    setAudience(chosen);
                    // The other kind of workspace offers other apps.
                    if (chosen !== audience) setSelectedApps(null);
                  }}
                  disabled={isCreating}
                />
              )}
              <div className="grid gap-2">
                <Label htmlFor="workspace-name">{t('sweep.shared.workspaceName')}</Label>
                <Input
                  id="workspace-name"
                  placeholder={isPersonal ? ownName : t('sweep.shared.workspaceNamePlaceholderExample')}
                  aria-describedby={isPersonal && ownName ? 'workspace-name-hint' : undefined}
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && canCreate) {
                      void handleCreate();
                    }
                  }}
                  disabled={isCreating}
                  autoFocus
                />
                {isPersonal && ownName && (
                  <p id="workspace-name-hint" className="text-xs text-muted-foreground">
                    {t('common.onboarding.workspaceStep.personalNameHint')}
                  </p>
                )}
              </div>

              <div className="grid gap-2">
                <Label htmlFor="workspace-country">{t('partner.createWorkspace.country')}</Label>
                <Select value={country || undefined} onValueChange={setCountry} disabled={isCreating}>
                  <SelectTrigger id="workspace-country">
                    <SelectValue placeholder={t('partner.createWorkspace.countryPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {countryOptions.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="workspace-apps">{t('sweep.shared.apps')}</Label>
                <p className="text-xs text-muted-foreground -mt-1">
                  {t('sweep.shared.chooseWhichAppsToEnable')}
                </p>
                <MultiSelect
                  id="workspace-apps"
                  aria-label={t('sweep.shared.apps')}
                  options={appOptions}
                  value={selectedApps}
                  onChange={setSelectedApps}
                  disabled={isCreating || isLoadingApps}
                  placeholder={isLoadingApps ? t('sweep.shared.loadingAppsEllipsis') : t('sweep.shared.selectApps')}
                  searchPlaceholder={t('sweep.shared.searchAppsPlaceholder')}
                  emptyText={t('sweep.shared.noAppsFound')}
                  className="py-1.5"
                  contentClassName="w-(--radix-popover-trigger-width)"
                  chipClassName="h-[22px] rounded text-[12px] font-medium leading-none [&>img]:size-3.5 [&>svg]:size-3.5"
                  maxDisplay={6}
                  modal
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={handleClose} disabled={isCreating}>
                {t('sweep.shared.cancel')}
              </Button>
              <Button
                onClick={handleCreate}
                disabled={!canCreate}
              >
                {isCreating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('sweep.shared.createWorkspace')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
