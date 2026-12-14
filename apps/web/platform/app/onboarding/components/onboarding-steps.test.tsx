/**
 * The four-step workspace setup: profile, workspace, role and apps. What the
 * wizard does with the answers is tested in onboarding-wizard.test.tsx.
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { common } from "../../../../../../packages/core/i18n/src/locales/en/common";
import { onboarding } from "../../../../../../packages/core/i18n/src/locales/en/onboarding";
import { OnboardingSteps, type OnboardingStepsProps } from "./onboarding-steps";

vi.mock("@/lib/i18n", () => ({
  getTranslations: (namespace: string) => (namespace === "onboarding" ? onboarding : common),
}));

const copy = common.onboarding;

function renderSteps(overrides: Partial<OnboardingStepsProps> = {}) {
  const onSubmit = vi.fn();
  render(
    <OnboardingSteps
      initialUserInfo={{ firstName: "", lastName: "", email: "alex@example.com" }}
      initialOrgInfo={null}
      availableApps={[
        { code: "weldflow", name: "WeldFlow", description: "", category: "", icon: "Kanban", path: "/weldflow" },
        { code: "weldcrm", name: "WeldCRM", description: "", category: "", icon: "Users", path: "/weldcrm" },
      ]}
      detectedCountry="NL"
      defaultRegion="aws-eu-central-1"
      onSubmit={onSubmit}
      {...overrides}
    />,
  );
  return { onSubmit };
}

describe("OnboardingSteps", () => {
  it("asks for a first and last name, then moves to the workspace step", async () => {
    const user = userEvent.setup();
    renderSteps();

    const next = screen.getByRole("button", { name: copy.profileStep.continue });
    expect(next).toBeDisabled();
    await user.type(screen.getByLabelText(copy.profileStep.firstNameLabel), "Alex");
    await user.type(screen.getByLabelText(copy.profileStep.lastNameLabel), "Morgan");
    await user.click(next);

    // The steps swap in place, so focus moves to the new step's heading.
    expect(screen.getByRole("heading", { name: copy.workspaceStep.title })).toHaveFocus();
  });

  it("goes back a step", async () => {
    const user = userEvent.setup();
    renderSteps({ initialStep: 2 });

    await user.click(screen.getByRole("button", { name: common.actions.back }));

    expect(screen.getByRole("heading", { name: copy.workspaceStep.title })).toBeInTheDocument();
  });

  it("asks which kind of work the person does before moving on", async () => {
    const user = userEvent.setup();
    renderSteps({ initialStep: 2 });

    const next = screen.getByRole("button", { name: copy.roleStep.continue });
    expect(next).toBeDisabled();
    await user.click(screen.getByLabelText(onboarding.roles.sales));
    expect(next).toBeEnabled();
  });

  it("preselects WeldCRM and sends every answer", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderSteps({
      initialStep: 3,
      initialUserInfo: { firstName: "Alex", lastName: "Morgan", email: "alex@example.com" },
      initialOrgInfo: { id: "org_1", name: "Acme" },
    });

    expect(screen.getByRole("checkbox", { name: /WeldCRM/ })).toBeChecked();
    await user.click(screen.getByRole("button", { name: copy.appsStep.getStarted }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        firstName: "Alex",
        lastName: "Morgan",
        picture: null,
        productUpdates: true,
        organizationName: "Acme",
        country: "NL",
        selectedApps: ["weldcrm"],
      }),
    );
  });

  it("starts from earlier answers, e.g. after the partner screen sent the person back", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderSteps({
      initialStep: 1,
      initialAnswers: {
        firstName: "Alex",
        lastName: "Morgan",
        picture: "data:image/webp;base64,AAAA",
        productUpdates: false,
        organizationName: "Acme",
        country: "BE",
        organizationSize: "2-10",
        referralSource: "A friend",
        role: "sales",
        selectedApps: ["weldflow"],
      },
    });

    expect(screen.getByLabelText(copy.workspaceStep.organizationNameLabel)).toHaveValue("Acme");
    expect(screen.getByLabelText(copy.workspaceStep.referralSourceLabel)).toHaveValue("A friend");
    await user.click(screen.getByRole("button", { name: copy.workspaceStep.continue }));
    await user.click(screen.getByRole("button", { name: copy.roleStep.continue }));
    await user.click(screen.getByRole("button", { name: copy.appsStep.getStarted }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        picture: "data:image/webp;base64,AAAA",
        productUpdates: false,
        country: "BE",
        organizationSize: "2-10",
        role: "sales",
        selectedApps: ["weldflow"],
      }),
    );
  });

  it("needs at least one app", async () => {
    const user = userEvent.setup();
    renderSteps({ initialStep: 3 });

    await user.click(screen.getByRole("checkbox", { name: /WeldCRM/ }));

    expect(screen.getByRole("button", { name: copy.appsStep.getStarted })).toBeDisabled();
  });
});
