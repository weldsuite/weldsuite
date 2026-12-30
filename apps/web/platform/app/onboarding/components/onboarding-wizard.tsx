import { useRef, useState } from "react";
import { useOrganizationList, workspaceRefOf } from "@/lib/auth";
import { getTranslations } from "@/lib/i18n";
import { adSourceFrom } from "@/lib/ad-source";
import { track } from "@/lib/analytics";
import { useCompleteOnboarding, useSaveOnboardingProfile } from "@/hooks/use-onboarding";
import type { PartnerTerritoryErrorDetails } from "@weldsuite/app-api-client/schemas/partners";
import { TerritoryScreen } from "@/components/partner/territory-screen";
import { territoryErrorDetails } from "@/lib/partner/api-errors";
import { setPendingOrganization } from "@/lib/pending-organization";
import { clearPendingProfilePicture, setPendingProfilePicture } from "../profile-picture";
import { OnboardingFrame } from "./onboarding-frame";
import { ProvisioningScreen } from "./provisioning-screen";
import type { OnboardingSetupProps, PersonalOffer } from "./onboarding-setup";
import { OnboardingSteps, type OnboardingStepsData } from "./onboarding-steps";

type OnboardingWizardProps = Pick<
  OnboardingSetupProps,
  | "initialUserInfo"
  | "initialOrgInfo"
  | "availableApps"
  | "detectedCountry"
  | "defaultRegion"
> & { personalOffer?: PersonalOffer | null; onlyPersonal?: boolean };

export function OnboardingWizard(props: Readonly<OnboardingWizardProps>) {
  const { setActive } = useOrganizationList();
  const completeOnboarding = useCompleteOnboarding();
  const saveProfile = useSaveOnboardingProfile();
  const submittingRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The new workspace's name once it is being set up: the setup screen shows it.
  const [provisioningName, setProvisioningName] = useState<string | null>(null);
  // Set when a partner serves the chosen country: no workspace was created.
  const [territory, setTerritory] = useState<PartnerTerritoryErrorDetails | null>(null);
  // The answers the partner screen interrupted. Coming back from it reopens
  // the steps with them, on the workspace step where the country is.
  const [answers, setAnswers] = useState<OnboardingStepsData | null>(null);

  async function handleSubmit(data: OnboardingStepsData) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setError(null);

    const { picture, ...workspace } = data;
    try {
      // The name goes onto the identity provider's account first: creating
      // the workspace reads it from there for the person's member record.
      // A failure here doesn't stop the signup; the name can be changed later
      // in Settings.
      const { firstName, lastName } = props.initialUserInfo;
      const nameChanged = data.firstName !== firstName || data.lastName !== lastName;
      try {
        await saveProfile.mutateAsync({
          ...(nameChanged ? { firstName: data.firstName, lastName: data.lastName } : {}),
          productUpdates: data.productUpdates,
        });
      } catch (profileError) {
        console.warn("[Onboarding] Could not save the profile:", profileError);
      }
      // Uploaded by the provisioning screen once the workspace is ready.
      if (picture) setPendingProfilePicture(picture);
      else clearPendingProfilePicture();

      const response = await completeOnboarding.mutateAsync({
        ...workspace,
        adSource: adSourceFrom(window.location.search),
      });
      const result = response.data;
      if (!result.success) {
        throw new Error(
          getTranslations("common").onboarding.errors.failedToComplete,
        );
      }

      track("Onboarding Completed", {
        audience: data.audience ?? "work",
        organization_size: data.organizationSize,
        role: data.role,
        country: data.country,
        referral_source: data.referralSource,
        selected_apps: data.selectedApps,
      });

      // The id the auth provider lists the workspace by (`workspaces.id` in
      // membership mode), so its URL ends up on the slug.
      const createdRef = workspaceRefOf({
        organizationId: result.clerkOrgId,
        workspaceId: result.workspaceId,
      });
      if (createdRef) {
        // Provisioning has started: an OIDC provider activates the org with a
        // redirect back to /onboarding, whose ProvisioningScreen then mustn't
        // start it again.
        setPendingOrganization(createdRef);
        if (setActive) await setActive({ organization: createdRef });
      }
      // Keep the existing readiness polling, retry, and finalization flow.
      setProvisioningName(data.organizationName);
    } catch (err) {
      // No workspace was created, so nothing will upload the picture; a
      // second submit stores it again.
      clearPendingProfilePicture();
      const details = territoryErrorDetails(err);
      if (details) {
        setAnswers(data);
        setTerritory(details);
        setIsSubmitting(false);
        submittingRef.current = false;
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : getTranslations("common").onboarding.errors.unexpectedError,
      );
      setIsSubmitting(false);
      submittingRef.current = false;
    }
  }

  if (provisioningName !== null) return <ProvisioningScreen skipRetry workspaceName={provisioningName} />;

  if (territory) {
    return (
      <OnboardingFrame>
        <div className="w-full max-w-sm">
          <TerritoryScreen
            page
            details={territory}
            defaultCompany={answers?.organizationName}
            selectedApps={answers?.selectedApps}
            onBack={() => setTerritory(null)}
            onClose={() => setTerritory(null)}
          />
        </div>
      </OnboardingFrame>
    );
  }

  return (
    <OnboardingSteps
      {...props}
      {...(answers ? { initialAnswers: answers, initialStep: 1 } : {})}
      onSubmit={handleSubmit}
      isSubmitting={isSubmitting}
      error={error}
    />
  );
}
