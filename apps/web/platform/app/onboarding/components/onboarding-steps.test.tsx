/**
 * The workspace setup: profile, workspace, role and apps, after who it is
 * for where private people can sign up. What the
 * wizard does with the answers is tested in onboarding-wizard.test.tsx.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { common } from "../../../../../../packages/core/i18n/src/locales/en/common";
import { onboarding } from "../../../../../../packages/core/i18n/src/locales/en/onboarding";
import { OnboardingSteps, type OnboardingStepsProps } from "./onboarding-steps";

const mocks = vi.hoisted(() => ({ shrink: vi.fn() }));
vi.mock("@/lib/i18n", () => ({
  getTranslations: (namespace: string) => (namespace === "onboarding" ? onboarding : common),
}));
vi.mock("../profile-picture", () => ({ shrinkPicture: mocks.shrink }));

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

beforeEach(() => {
  mocks.shrink.mockReset();
});

const photo = () => new File(["x"], "me.png", { type: "image/png" });
const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;

describe("OnboardingSteps", () => {
  it("takes a new profile picture, shrunk, and can drop it again", async () => {
    const user = userEvent.setup();
    mocks.shrink.mockResolvedValue("data:image/webp;base64,NEW");
    renderSteps();

    // The picture itself and the text button next to it both open the file picker.
    expect(screen.getAllByRole("button", { name: copy.profileStep.uploadImage })).toHaveLength(2);
    await user.upload(fileInput(), photo());

    const remove = await screen.findByRole("button", { name: copy.profileStep.remove });
    expect(mocks.shrink).toHaveBeenCalledWith(expect.any(File));
    expect(document.querySelector('img[src="data:image/webp;base64,NEW"]')).not.toBeNull();

    await user.click(remove);
    expect(document.querySelector('img[src="data:image/webp;base64,NEW"]')).toBeNull();
    expect(screen.queryByRole("button", { name: copy.profileStep.remove })).not.toBeInTheDocument();
  });

  it("keeps the current picture when the file isn't an image it can read", async () => {
    const user = userEvent.setup();
    mocks.shrink.mockRejectedValue(new Error("not an image"));
    renderSteps();

    await user.upload(fileInput(), photo());

    await waitFor(() => expect(mocks.shrink).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: copy.profileStep.remove })).not.toBeInTheDocument();
  });

  it("lets the person pick another country", async () => {
    const user = userEvent.setup();
    renderSteps({ initialStep: 1 });

    const country = screen.getByRole("combobox", { name: copy.workspaceStep.countryLabel });
    expect(country).toHaveTextContent("Netherlands");
    await user.click(country);
    await user.click(await screen.findByRole("option", { name: "Belgium" }));

    expect(screen.getByRole("combobox", { name: copy.workspaceStep.countryLabel })).toHaveTextContent("Belgium");
  });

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

  describe("where private people can sign up", () => {
    const personalOffer = { apps: ["weldmail", "weldflow"], defaultApps: ["weldmail"] };
    const catalogue = [
      { code: "weldflow", name: "WeldFlow", description: "", category: "", icon: "Kanban", path: "/weldflow" },
      { code: "weldcrm", name: "WeldCRM", description: "", category: "", icon: "Users", path: "/weldcrm" },
      { code: "weldmail", name: "WeldMail", description: "", category: "", icon: "Mail", path: "/weldmail" },
    ];
    const alex = { firstName: "Alex", lastName: "Morgan", email: "alex@example.com" };

    it("asks first whether it is for work or for yourself", async () => {
      const user = userEvent.setup();
      renderSteps({ personalOffer });

      const next = screen.getByRole("button", { name: copy.audienceStep.continue });
      expect(next).toBeDisabled();
      expect(screen.getByRole("group", { name: copy.audienceStep.title })).toBeInTheDocument();
      await user.click(screen.getByRole("radio", { name: copy.audienceStep.work }));
      expect(screen.getByText("1/5")).toBeInTheDocument();
      await user.click(next);

      expect(screen.getByRole("heading", { name: copy.profileStep.title })).toHaveFocus();
      await user.click(screen.getByRole("button", { name: common.actions.back }));
      expect(screen.getByRole("radio", { name: copy.audienceStep.work })).toBeChecked();
    });

    it("doesn't ask somebody whose new address needs a workspace of their own", async () => {
      const user = userEvent.setup();
      renderSteps({ personalOffer, onlyPersonal: true, initialUserInfo: alex, availableApps: catalogue });

      expect(screen.queryByRole("radio", { name: copy.audienceStep.work })).not.toBeInTheDocument();
      expect(screen.getByText("1/3")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: copy.profileStep.continue }));
      expect(screen.queryByLabelText(copy.workspaceStep.organizationNameLabel)).not.toBeInTheDocument();
    });

    it("asks a private person nothing about a company or a role, and offers the apps of their plans", async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderSteps({ personalOffer, initialUserInfo: alex, availableApps: catalogue });

      await user.click(screen.getByRole("radio", { name: copy.audienceStep.personal }));
      await user.click(screen.getByRole("button", { name: copy.audienceStep.continue }));
      await user.click(screen.getByRole("button", { name: copy.profileStep.continue }));

      expect(screen.getByText("3/4")).toBeInTheDocument();
      expect(screen.queryByLabelText(copy.workspaceStep.organizationNameLabel)).not.toBeInTheDocument();
      expect(screen.queryByText(copy.workspaceStep.organizationSizeLabel)).not.toBeInTheDocument();
      expect(screen.getByLabelText(copy.workspaceStep.personalNameLabel)).toHaveValue("");
      await user.click(screen.getByRole("button", { name: copy.workspaceStep.continue }));

      expect(screen.queryByRole("checkbox", { name: /WeldCRM/ })).not.toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: /WeldMail/ })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: /WeldFlow/ })).not.toBeChecked();
      await user.click(screen.getByRole("button", { name: copy.appsStep.getStarted }));

      const sent = onSubmit.mock.calls[0][0];
      expect(sent).toMatchObject({ audience: "personal", organizationName: "Alex Morgan", selectedApps: ["weldmail"] });
      expect(sent).not.toHaveProperty("organizationSize");
      expect(sent).not.toHaveProperty("role");
    });

    it("keeps asking a company everything, and says it is for work", async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderSteps({
        personalOffer,
        initialStep: 1,
        availableApps: catalogue,
        initialAnswers: {
          ...alex,
          picture: null,
          productUpdates: true,
          organizationName: "Acme",
          country: "NL",
          organizationSize: "2-10",
          referralSource: "A friend",
          role: "sales",
          selectedApps: ["weldcrm"],
          audience: "work",
        },
      });

      expect(screen.getByLabelText(copy.workspaceStep.organizationNameLabel)).toHaveValue("Acme");
      await user.click(screen.getByRole("button", { name: copy.workspaceStep.continue }));
      await user.click(screen.getByRole("button", { name: copy.roleStep.continue }));
      await user.click(screen.getByRole("button", { name: copy.appsStep.getStarted }));

      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          audience: "work",
          organizationSize: "2-10",
          role: "sales",
          selectedApps: ["weldcrm"],
        }),
      );
    });

    it("doesn't ask while no plan for private people is on sale", async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderSteps({ initialStep: 3, initialUserInfo: alex });

      expect(screen.queryByRole("radio")).not.toBeInTheDocument();
      expect(screen.getByText("4/4")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: copy.appsStep.getStarted }));
      expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("audience");
    });
  });
});
