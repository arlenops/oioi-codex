import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AutoUpdatePrompt } from "@/components/AutoUpdatePrompt";

const update = vi.hoisted(() => ({
  readyUpdate: null as { version: string } | null,
  routingInUse: false,
  isInstalling: false,
  installUpdate: vi.fn(async () => "restarting" as const),
  refreshAutoUpdate: vi.fn(async () => {}),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { version?: string }) =>
      options?.version ? `${key}:${options.version}` : key,
  }),
}));

vi.mock("@/contexts/UpdateContext", () => ({
  useUpdate: () => update,
}));

const DISMISSED_KEY = "oioi-codex:autoUpdate:promptDismissedVersion";

describe("AutoUpdatePrompt", () => {
  beforeEach(() => {
    localStorage.clear();
    update.readyUpdate = null;
    update.routingInUse = false;
    update.isInstalling = false;
    update.installUpdate.mockClear();
    update.refreshAutoUpdate.mockClear();
  });

  it("renders nothing until an update has been downloaded", () => {
    const { container } = render(<AutoUpdatePrompt />);
    expect(container).toBeEmptyDOMElement();
  });

  it("asks before installing and warns when routing is in use", () => {
    update.readyUpdate = { version: "4.1.0" };
    update.routingInUse = true;
    render(<AutoUpdatePrompt />);

    expect(screen.getByText("autoUpdate.readyTitle:4.1.0")).toBeInTheDocument();
    expect(screen.getByText("autoUpdate.readyBodyRouting")).toBeInTheDocument();
    expect(update.installUpdate).not.toHaveBeenCalled();
  });

  it("installs only when the user confirms", async () => {
    update.readyUpdate = { version: "4.1.0" };
    render(<AutoUpdatePrompt />);

    await userEvent.click(screen.getByText("autoUpdate.installNow"));
    expect(update.installUpdate).toHaveBeenCalledTimes(1);
  });

  it("disables actions while installing", () => {
    update.readyUpdate = { version: "4.1.0" };
    update.isInstalling = true;
    render(<AutoUpdatePrompt />);

    expect(
      screen.getByRole("button", { name: "autoUpdate.later" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "settings.updating" }),
    ).toBeDisabled();
  });

  it("'Later' hides the prompt for that version and remembers it", async () => {
    update.readyUpdate = { version: "4.1.0" };
    const { container, rerender } = render(<AutoUpdatePrompt />);

    await userEvent.click(screen.getByText("autoUpdate.later"));
    expect(container).toBeEmptyDOMElement();
    expect(localStorage.getItem(DISMISSED_KEY)).toBe("4.1.0");

    // 之后下好了更新的版本，照样再问
    update.readyUpdate = { version: "4.1.1" };
    rerender(<AutoUpdatePrompt />);
    await waitFor(() =>
      expect(
        screen.getByText("autoUpdate.readyTitle:4.1.1"),
      ).toBeInTheDocument(),
    );
  });
});
