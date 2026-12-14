/**
 * The "Setting up {workspace}" screen: progress while the database is
 * prepared, then finalizing, the waiting profile picture and the switch into
 * the new workspace; a way to retry when the backend reports a failure.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { common } from "../../../../../../packages/core/i18n/src/locales/en/common";
import { ProvisioningScreen } from "./provisioning-screen";

const PICTURE_KEY = "weldsuite:pending-profile-picture";

const mocks = vi.hoisted(() => ({
  status: undefined as { provisioned?: boolean; migrated?: boolean; failed?: boolean } | undefined,
  retry: vi.fn(),
  finalize: vi.fn(),
  upload: vi.fn(),
  setActive: vi.fn(),
}));
vi.mock("@/lib/i18n", () => ({ getTranslations: () => common }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  useAuth: () => ({ orgId: "ws_new" }),
  useOrganization: () => ({ organization: { name: "Fallback Workspace" } }),
  useOrganizationList: () => ({ setActive: mocks.setActive }),
}));
vi.mock("@/hooks/use-onboarding", () => ({
  useDatabaseStatus: () => ({ data: mocks.status }),
  useRetryProvisioning: () => ({ mutateAsync: mocks.retry }),
  useFinalizeOnboarding: () => ({ mutateAsync: mocks.finalize }),
}));
vi.mock("@/hooks/queries/use-self-profile-queries", () => ({
  useUploadSelfAvatar: () => ({ mutateAsync: mocks.upload }),
}));

const copy = common.onboarding.provisioning;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.status = undefined;
  mocks.retry.mockResolvedValue(undefined);
  mocks.finalize.mockResolvedValue(undefined);
  mocks.upload.mockResolvedValue(undefined);
  mocks.setActive.mockResolvedValue(undefined);
  window.sessionStorage.clear();
});

describe("ProvisioningScreen", () => {
  it("names the workspace and shows the first step running", () => {
    render(<ProvisioningScreen skipRetry workspaceName="Acme" />);

    expect(screen.getByRole("heading", { name: "Setting up Acme" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Setting up Acme" })).toHaveAttribute("aria-valuetext", "1 of 3");
    expect(screen.getByRole("status")).toHaveTextContent(`${copy.stepDatabase}…`);
    expect(mocks.retry).not.toHaveBeenCalled();
  });

  it("falls back to the active workspace's name, and starts provisioning when opened on its own", () => {
    render(<ProvisioningScreen />);

    expect(screen.getByRole("heading", { name: "Setting up Fallback Workspace" })).toBeInTheDocument();
    expect(mocks.retry).toHaveBeenCalledTimes(1);
  });

  it("finalizes, uploads the waiting picture and switches to the new workspace once the database is ready", async () => {
    window.sessionStorage.setItem(PICTURE_KEY, "data:image/webp;base64,AAAA");
    mocks.status = { provisioned: true, migrated: true };
    render(<ProvisioningScreen skipRetry workspaceName="Acme" />);

    await waitFor(() => expect(mocks.setActive).toHaveBeenCalledWith({ organization: "ws_new" }));
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    expect(mocks.upload).toHaveBeenCalledWith({ file: "data:image/webp;base64,AAAA", fileName: "profile-picture" });
    expect(window.sessionStorage.getItem(PICTURE_KEY)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(copy.opening);
  });

  it("still opens the workspace when the picture can't be uploaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    window.sessionStorage.setItem(PICTURE_KEY, "data:image/webp;base64,AAAA");
    mocks.upload.mockRejectedValue(new Error("too large"));
    mocks.status = { provisioned: true, migrated: true };
    render(<ProvisioningScreen skipRetry workspaceName="Acme" />);

    await waitFor(() => expect(mocks.setActive).toHaveBeenCalledWith({ organization: "ws_new" }));
    warn.mockRestore();
  });

  it("offers a retry when setting up failed", async () => {
    const user = userEvent.setup();
    mocks.status = { failed: true };
    render(<ProvisioningScreen skipRetry workspaceName="Acme" />);

    expect(screen.getByRole("alert")).toHaveTextContent(copy.failedTitle);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: copy.tryAgain }));

    expect(mocks.retry).toHaveBeenCalledTimes(1);
  });
});
