import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { common } from "../../../../../../packages/core/i18n/src/locales/en/common";
import { setRuntimeConfig } from "@/lib/runtime-config";
import { OnboardingSetup, type OnboardingSetupProps } from "./onboarding-setup";

vi.mock("@/lib/i18n", () => ({ getTranslations: () => common }));

const props: OnboardingSetupProps = {
  initialUserInfo: { firstName: "", lastName: "", email: "alex@example.com" },
  initialOrgInfo: null,
  availableApps: [
    {
      code: "crm",
      name: "CRM",
      description: "",
      category: "",
      icon: "Users",
      path: "/crm",
    },
  ],
  detectedCountry: "NL",
  defaultRegion: "aws-eu-central-1",
  onSubmit: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("quick workspace setup", () => {
  it("requires only a trimmed workspace name when the catalog is unavailable", async () => {
    const user = userEvent.setup();
    render(<OnboardingSetup {...props} availableApps={[]} />);
    const submit = screen.getByRole("button", { name: "Create workspace" });
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText("Workspace name"), "   ");
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText("Workspace name"), "Acme  ");
    await user.click(submit);
    expect(props.onSubmit).toHaveBeenCalledWith({
      organizationName: "Acme",
      country: "NL",
      region: "aws-eu-central-1",
      selectedApps: [],
    });
    expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("How did you find us?"),
    ).not.toBeInTheDocument();
  });

  it("preselects WeldCRM over the other apps in the catalog", async () => {
    const user = userEvent.setup();
    render(
      <OnboardingSetup
        {...props}
        availableApps={[
          { ...props.availableApps[0], code: "mail", name: "Mail" },
          { ...props.availableApps[0], code: "crm", name: "CRM" },
        ]}
      />,
    );
    await user.click(screen.getByText("Choose apps"));
    const [mail, crm] = screen.getAllByTestId("onboarding-app-btn");
    expect(crm).toHaveAttribute("aria-pressed", "true");
    expect(mail).toHaveAttribute("aria-pressed", "false");
  });

  it("labels every app with its product name, not a description of it", async () => {
    const user = userEvent.setup();
    render(
      <OnboardingSetup
        {...props}
        availableApps={[
          { ...props.availableApps[0], code: "crm", name: "CRM" },
          { ...props.availableApps[0], code: "helpdesk", name: "Helpdesk" },
          { ...props.availableApps[0], code: "weldmail", name: "WeldMail" },
          { ...props.availableApps[0], code: "weldflow", name: "WeldFlow" },
          { ...props.availableApps[0], code: "social", name: "Social" },
        ]}
      />,
    );
    await user.click(screen.getByText("Choose apps"));
    expect(
      screen.getAllByTestId("onboarding-app-btn").map((app) => app.textContent),
    ).toEqual(["WeldCRM", "WeldDesk", "WeldMail", "WeldFlow", "WeldSocial"]);
  });

  it("updates suggested regions but preserves an explicit storage choice", async () => {
    const user = userEvent.setup();
    render(<OnboardingSetup {...props} />);
    await user.click(screen.getByText("Country and data storage"));
    await user.selectOptions(screen.getByLabelText("Country"), "US");
    expect(screen.getByLabelText("Data storage region")).toHaveValue(
      "aws-us-east-1",
    );
    await user.selectOptions(
      screen.getByLabelText("Data storage region"),
      "aws-eu-west-2",
    );
    await user.selectOptions(screen.getByLabelText("Country"), "AU");
    expect(screen.getByLabelText("Data storage region")).toHaveValue(
      "aws-eu-west-2",
    );
  });

  it("asks only for the country where the deployment has one location", async () => {
    setRuntimeConfig({ backend: "rust", edition: "eu", unavailableFeatures: ["data-regions"] });
    try {
      const user = userEvent.setup();
      render(<OnboardingSetup {...props} />);
      expect(screen.queryByText("Country and data storage")).not.toBeInTheDocument();
      const summary = screen.getByText("Country", { selector: "summary span" });
      expect(summary).toHaveTextContent("Netherlands");
      await user.click(summary);
      expect(screen.getByLabelText("Country")).toHaveValue("NL");
      expect(screen.queryByLabelText("Data storage region")).not.toBeInTheDocument();
      await user.type(screen.getByLabelText("Workspace name"), "Acme");
      await user.click(screen.getByRole("button", { name: "Create workspace" }));
      expect(props.onSubmit).toHaveBeenCalledWith({
        organizationName: "Acme",
        country: "NL",
        selectedApps: ["crm"],
      });
    } finally {
      setRuntimeConfig(null);
    }
  });

  it("submits the preselected app and blocks submission once it is deselected", async () => {
    const user = userEvent.setup();
    render(<OnboardingSetup {...props} />);
    await user.type(screen.getByLabelText("Workspace name"), "Acme");
    await user.click(screen.getByText("Choose apps"));
    const app = screen.getByTestId("onboarding-app-btn");
    expect(app).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Create workspace" }));
    expect(props.onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedApps: ["crm"] }),
    );
    app.focus();
    await user.keyboard(" ");
    expect(app).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("button", { name: "Create workspace" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "Pick at least one app to start with. You can add more later from the App Store.",
      ),
    ).toBeInTheDocument();
  });

  it("disables all inputs and blocks form submission while saving", () => {
    render(
      <OnboardingSetup
        {...props}
        initialOrgInfo={{ id: "org", name: "Acme" }}
        isSubmitting
      />,
    );
    expect(screen.getByLabelText("Workspace name")).toBeDisabled();
    fireEvent.submit(screen.getByLabelText("Workspace name").closest("form")!);
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("links the privacy policy and terms on the website, not in the app", () => {
    render(<OnboardingSetup {...props} />);
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
      "href",
      "https://www.weldsuite.eu/privacy",
    );
    expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute(
      "href",
      "https://www.weldsuite.eu/terms",
    );
  });
});
