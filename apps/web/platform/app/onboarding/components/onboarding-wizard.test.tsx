/**
 * What the wizard does with the four steps' answers: save the profile, create
 * the workspace, hand off to the setup screen, or show the partner that serves
 * the country. The steps themselves are tested in onboarding-steps.test.tsx.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError } from "@weldsuite/api-client";
import { common } from "../../../../../../packages/core/i18n/src/locales/en/common";
import { clearAuthImplementation, setAuthImplementation, type AuthImplementation } from "@/lib/auth";
import type { OnboardingStepsData, OnboardingStepsProps } from "./onboarding-steps";
import { OnboardingWizard } from "./onboarding-wizard";

const PICTURE_KEY = "weldsuite:pending-profile-picture";

/** What the wizard sends to create the workspace: every answer but the picture. */
const workspace: Omit<OnboardingStepsData, "picture"> = {
  firstName: "Alex",
  lastName: "Morgan",
  productUpdates: true,
  organizationName: "Acme",
  country: "NL",
  organizationSize: "2-10",
  referralSource: "A friend",
  role: "sales",
  selectedApps: ["crm"],
};
const answers: OnboardingStepsData = { ...workspace, picture: null };

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  saveProfile: vi.fn(),
  setActive: vi.fn(),
  track: vi.fn(),
  answers: null as OnboardingStepsData | null,
  stepsProps: null as OnboardingStepsProps | null,
}));
vi.mock("@/lib/i18n", () => ({ getTranslations: () => common }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  useOrganizationList: () => ({ setActive: mocks.setActive }),
}));
vi.mock("@/hooks/use-onboarding", () => ({
  useCompleteOnboarding: () => ({ mutateAsync: mocks.complete }),
  useSaveOnboardingProfile: () => ({ mutateAsync: mocks.saveProfile }),
}));
vi.mock("@/lib/analytics", () => ({ track: mocks.track }));
vi.mock("./provisioning-screen", () => ({
  ProvisioningScreen: ({ workspaceName }: { workspaceName?: string }) => <p>Setting up {workspaceName}</p>,
}));
vi.mock("@/components/partner/territory-screen", () => ({
  TerritoryScreen: ({
    details,
    defaultCompany,
    onBack,
  }: {
    details: { partner: { name: string } };
    defaultCompany?: string;
    onBack?: () => void;
  }) => (
    <div>
      <p>
        {details.partner.name} serves {defaultCompany}
      </p>
      <button type="button" onClick={onBack}>
        Back
      </button>
    </div>
  ),
}));
// A stand-in for the four steps that hands the wizard a finished set of answers.
vi.mock("./onboarding-steps", () => ({
  OnboardingSteps: (stepsProps: OnboardingStepsProps) => {
    mocks.stepsProps = stepsProps;
    const { onSubmit, isSubmitting, error } = stepsProps;
    return (
      <div>
        {error && <p role="alert">{error}</p>}
        <button type="button" disabled={isSubmitting} onClick={() => mocks.answers && onSubmit(mocks.answers)}>
          Get started
        </button>
      </div>
    );
  },
}));

const props = {
  initialUserInfo: { firstName: "", lastName: "", email: "alex@example.com" },
  initialOrgInfo: null,
  availableApps: [],
  detectedCountry: "NL",
  defaultRegion: "aws-eu-central-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.answers = answers;
  mocks.saveProfile.mockResolvedValue({ data: { success: true } });
  mocks.setActive.mockResolvedValue(undefined);
  window.sessionStorage.clear();
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
  window.sessionStorage.clear();
});

describe("OnboardingWizard", () => {
  it("saves a new name, creates the workspace and hands off once it is activated", async () => {
    const user = userEvent.setup();
    mocks.complete.mockResolvedValue({ data: { success: true, clerkOrgId: "org_new" } });
    render(<OnboardingWizard {...props} />);

    await user.click(screen.getByRole("button", { name: "Get started" }));

    expect(mocks.saveProfile).toHaveBeenCalledWith({ firstName: "Alex", lastName: "Morgan", productUpdates: true });
    expect(mocks.complete).toHaveBeenCalledWith(workspace);
    expect(mocks.setActive).toHaveBeenCalledWith({ organization: "org_new" });
    expect(mocks.track).toHaveBeenCalledWith("Onboarding Completed", expect.objectContaining({ role: "sales" }));
    expect(await screen.findByText("Setting up Acme")).toBeInTheDocument();
  });

  it("sends the ad that brought the person with the workspace", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/onboarding?utm_source=google&utm_campaign=crm-nl");
    mocks.complete.mockResolvedValue({ data: { success: true, clerkOrgId: "org_new" } });
    render(<OnboardingWizard {...props} />);

    await user.click(screen.getByRole("button", { name: "Get started" }));

    expect(mocks.complete).toHaveBeenCalledWith({ ...workspace, adSource: { source: "google", campaign: "crm-nl" } });
  });

  it("creates a private person's workspace without anything about a company", async () => {
    const user = userEvent.setup();
    const personalOffer = { apps: ["weldmail"], defaultApps: ["weldmail"] };
    const { organizationSize: _size, role: _role, ...rest } = workspace;
    const personal = { ...rest, organizationName: "Alex Morgan", audience: "personal" as const };
    mocks.answers = { ...personal, picture: null };
    mocks.complete.mockResolvedValue({ data: { success: true, clerkOrgId: "org_new" } });
    render(<OnboardingWizard {...props} personalOffer={personalOffer} />);

    expect(mocks.stepsProps?.personalOffer).toBe(personalOffer);
    await user.click(screen.getByRole("button", { name: "Get started" }));

    expect(mocks.complete).toHaveBeenCalledWith(personal);
    expect(await screen.findByText("Setting up Alex Morgan")).toBeInTheDocument();
  });

  it("leaves a name the account already has alone", async () => {
    const user = userEvent.setup();
    mocks.complete.mockResolvedValue({ data: { success: true, clerkOrgId: "org_new" } });
    render(<OnboardingWizard {...props} initialUserInfo={{ ...props.initialUserInfo, firstName: "Alex", lastName: "Morgan" }} />);

    await user.click(screen.getByRole("button", { name: "Get started" }));

    expect(mocks.saveProfile).toHaveBeenCalledWith({ productUpdates: true });
  });

  it("still creates the workspace when the profile can't be saved", async () => {
    const user = userEvent.setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.saveProfile.mockRejectedValue(new Error("offline"));
    mocks.complete.mockResolvedValue({ data: { success: true, clerkOrgId: "org_new" } });
    render(<OnboardingWizard {...props} />);

    await user.click(screen.getByRole("button", { name: "Get started" }));

    expect(mocks.complete).toHaveBeenCalledWith(workspace);
    expect(await screen.findByText("Setting up Acme")).toBeInTheDocument();
    warn.mockRestore();
  });

  it("keeps a new picture for the setup screen to upload", async () => {
    const user = userEvent.setup();
    mocks.answers = { ...answers, picture: "data:image/webp;base64,AAAA" };
    mocks.complete.mockResolvedValue({ data: { success: true, clerkOrgId: "org_new" } });
    render(<OnboardingWizard {...props} />);

    await user.click(screen.getByRole("button", { name: "Get started" }));

    expect(mocks.complete).toHaveBeenCalledWith(workspace);
    expect(window.sessionStorage.getItem(PICTURE_KEY)).toBe("data:image/webp;base64,AAAA");
  });

  it("activates the new workspace by workspaces.id in membership mode (WeldID), so its URL gets the slug", async () => {
    const user = userEvent.setup();
    setAuthImplementation({ workspaceIds: "workspace" } as AuthImplementation);
    try {
      mocks.complete.mockResolvedValue({ data: { success: true, clerkOrgId: "org_new", workspaceId: "ws_new" } });
      render(<OnboardingWizard {...props} />);

      await user.click(screen.getByRole("button", { name: "Get started" }));

      await waitFor(() => expect(mocks.setActive).toHaveBeenCalledWith({ organization: "ws_new" }));
      expect(window.sessionStorage.getItem("weldsuite:pending-org")).toBe("ws_new");
    } finally {
      clearAuthImplementation();
    }
  });

  it("shows the error, drops the waiting picture and allows one retry at a time", async () => {
    const user = userEvent.setup();
    mocks.answers = { ...answers, picture: "data:image/webp;base64,AAAA" };
    mocks.complete.mockRejectedValueOnce(new Error("Please try again"));
    render(<OnboardingWizard {...props} />);

    await user.click(screen.getByRole("button", { name: "Get started" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please try again");
    expect(window.sessionStorage.getItem(PICTURE_KEY)).toBeNull();

    mocks.complete.mockReturnValue(new Promise(() => {}));
    await user.click(screen.getByRole("button", { name: "Get started" }));
    await waitFor(() => expect(mocks.complete).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "Get started" })).toBeDisabled();
  });

  it("shows the partner that serves the country instead of creating a workspace", async () => {
    const user = userEvent.setup();
    mocks.complete.mockRejectedValue(
      new ApiError("A partner serves this country", 409, {
        error: {
          code: "PARTNER_TERRITORY",
          message: "A partner serves this country",
          details: {
            country: "BE",
            partner: {
              id: "ptr_1",
              name: "Benelux Cloud Partners",
              logoUrl: null,
              websiteUrl: null,
              supportEmail: null,
              supportUrl: null,
            },
          },
        },
      }),
    );
    render(<OnboardingWizard {...props} />);

    await user.click(screen.getByRole("button", { name: "Get started" }));

    expect(await screen.findByText("Benelux Cloud Partners serves Acme")).toBeInTheDocument();
    expect(mocks.setActive).not.toHaveBeenCalled();

    // Back to the steps with every answer kept, on the step with the country.
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Get started" })).toBeInTheDocument();
    expect(mocks.stepsProps).toMatchObject({ initialStep: 1, initialAnswers: answers });
  });
});
