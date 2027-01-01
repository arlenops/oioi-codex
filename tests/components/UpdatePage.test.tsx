import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UpdatePage } from "@/components/update/UpdatePage";
import { UpdateProvider } from "@/contexts/UpdateContext";
import { UPDATE_DOWNLOAD_PROGRESS_EVENT } from "@/lib/updater";
import { emitTauriEvent } from "../msw/tauriMocks";

const mocks = vi.hoisted(() => {
  const status = {
    supported: true,
    enabled: false,
    downloading: false,
    installing: false,
    ready: null as { version: string } | null,
    routingInUse: false,
  };
  const settingsApi = {
    getAutoUpdateStatus: vi.fn(async () => ({
      ...status,
      ready: status.ready ? { ...status.ready } : null,
    })),
    downloadAppUpdate: vi.fn(async () => null),
    installUpdateAndRestart: vi.fn(async () => true),
    openExternal: vi.fn(async () => {}),
    openPortableUpdateDownload: vi.fn(async () => {}),
  };
  return {
    status,
    settingsApi,
    settingsState: { autoUpdateEnabled: false as boolean | undefined },
    isPortable: false,
    checkForUpdate: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
  };
});

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: { version?: string }) =>
        options?.version ? `${key}:${options.version}` : key,
      i18n: {
        language: "zh",
        resolvedLanguage: "zh",
      },
    }),
  };
});

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(async () => "0.4.5"),
}));

vi.mock("@/lib/api/settings", () => ({
  settingsApi: mocks.settingsApi,
}));

vi.mock("@/lib/api", () => ({
  settingsApi: mocks.settingsApi,
  providersApi: {
    updateTrayMenu: vi.fn(async () => {}),
  },
}));

vi.mock("@/lib/updater", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/updater")>()),
  checkForUpdate: mocks.checkForUpdate,
}));

vi.mock("@/hooks/useSettings", () => ({
  useSettings: () => ({
    settings: mocks.settingsState,
    isPortable: mocks.isPortable,
    autoSaveSettings: vi.fn(async () => true),
    updateSettings: vi.fn(),
  }),
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

function TabHarness({ showUpdate }: { showUpdate: boolean }) {
  return showUpdate ? <UpdatePage /> : <div data-testid="other-tab">other</div>;
}

describe("UpdatePage", () => {
  beforeEach(() => {
    mocks.settingsState.autoUpdateEnabled = false;
    mocks.isPortable = false;
    mocks.status.supported = true;
    mocks.status.enabled = false;
    mocks.status.downloading = false;
    mocks.status.installing = false;
    mocks.status.ready = null;
    mocks.status.routingInUse = false;

    mocks.settingsApi.getAutoUpdateStatus.mockClear();
    mocks.settingsApi.downloadAppUpdate.mockClear();
    mocks.settingsApi.installUpdateAndRestart.mockReset();
    mocks.settingsApi.installUpdateAndRestart.mockResolvedValue(true);
    mocks.settingsApi.openExternal.mockClear();
    mocks.settingsApi.openPortableUpdateDownload.mockClear();

    mocks.checkForUpdate.mockReset();
    mocks.checkForUpdate.mockResolvedValue({
      status: "available",
      info: { currentVersion: "0.4.5", availableVersion: "0.4.6" },
    });
    mocks.toastSuccess.mockClear();
    mocks.toastError.mockClear();
  });

  it("keeps the update button disabled and in updating state across tab switches", async () => {
    mocks.settingsApi.installUpdateAndRestart.mockImplementation(
      () => new Promise<boolean>(() => {}),
    );

    const { rerender } = render(
      <UpdateProvider>
        <TabHarness showUpdate={true} />
      </UpdateProvider>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "settings.checkForUpdates" }),
    );
    const updateButton = await screen.findByRole("button", {
      name: "settings.updateTo:0.4.6",
    });

    await userEvent.click(updateButton);
    expect(mocks.settingsApi.installUpdateAndRestart).toHaveBeenCalledTimes(1);

    const updatingButton = await screen.findByRole("button", {
      name: "settings.updating",
    });
    expect(updatingButton).toBeDisabled();

    // 切换到其他标签页（卸载 UpdatePage）
    rerender(
      <UpdateProvider>
        <TabHarness showUpdate={false} />
      </UpdateProvider>,
    );
    expect(screen.getByTestId("other-tab")).toBeInTheDocument();

    // 切回更新标签页（重新挂载 UpdatePage）
    rerender(
      <UpdateProvider>
        <TabHarness showUpdate={true} />
      </UpdateProvider>,
    );

    const remountedButton = await screen.findByRole("button", {
      name: "settings.updating",
    });
    expect(remountedButton).toBeDisabled();
    expect(mocks.settingsApi.installUpdateAndRestart).toHaveBeenCalledTimes(1);
    expect(mocks.settingsApi.openExternal).not.toHaveBeenCalled();
    expect(mocks.settingsApi.openPortableUpdateDownload).not.toHaveBeenCalled();
  });

  it("retains download percentage across tab switches", async () => {
    mocks.settingsApi.installUpdateAndRestart.mockImplementation(
      () => new Promise<boolean>(() => {}),
    );

    const { rerender } = render(
      <UpdateProvider>
        <TabHarness showUpdate={true} />
      </UpdateProvider>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "settings.checkForUpdates" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "settings.updateTo:0.4.6" }),
    );

    act(() => {
      emitTauriEvent(UPDATE_DOWNLOAD_PROGRESS_EVENT, {
        downloaded: 50,
        total: 100,
      });
    });

    expect(
      await screen.findByRole("button", { name: "settings.updating (50%)" }),
    ).toBeDisabled();

    rerender(
      <UpdateProvider>
        <TabHarness showUpdate={false} />
      </UpdateProvider>,
    );
    rerender(
      <UpdateProvider>
        <TabHarness showUpdate={true} />
      </UpdateProvider>,
    );

    expect(
      await screen.findByRole("button", { name: "settings.updating (50%)" }),
    ).toBeDisabled();
  });

  it("does not jump to GitHub when installUpdateAndRestart rejects", async () => {
    mocks.settingsApi.installUpdateAndRestart.mockRejectedValueOnce(
      new Error("network timeout"),
    );

    render(
      <UpdateProvider>
        <TabHarness showUpdate={true} />
      </UpdateProvider>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "settings.checkForUpdates" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "settings.updateTo:0.4.6" }),
    );

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith("settings.updateFailed", {
        description: "network timeout",
        closeButton: true,
      }),
    );
    expect(mocks.settingsApi.openExternal).not.toHaveBeenCalled();
    expect(mocks.settingsApi.openPortableUpdateDownload).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "settings.updateTo:0.4.6" }),
    ).toBeEnabled();
  });

  it("shows updating disabled state when backend reports installing on mount", async () => {
    mocks.status.installing = true;

    render(
      <UpdateProvider>
        <TabHarness showUpdate={true} />
      </UpdateProvider>,
    );

    const button = await screen.findByRole("button", {
      name: "settings.updating",
    });
    expect(button).toBeDisabled();
  });

  it("defaults autoUpdateEnabled switch to enabled when setting is omitted", async () => {
    mocks.settingsState.autoUpdateEnabled = undefined;
    mocks.status.supported = true;
    mocks.status.enabled = true;

    render(
      <UpdateProvider>
        <TabHarness showUpdate={true} />
      </UpdateProvider>,
    );

    const toggle = await screen.findByRole("switch", {
      name: "autoUpdate.toggle",
    });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("updatePage.autoUpdateOn")).toBeInTheDocument();
  });

  it("uses in-app update and enables auto-update toggle for supported Windows portable builds", async () => {
    mocks.isPortable = true;
    mocks.status.supported = true;
    mocks.settingsState.autoUpdateEnabled = true;
    mocks.status.enabled = true;

    render(
      <UpdateProvider>
        <TabHarness showUpdate={true} />
      </UpdateProvider>,
    );

    const toggle = await screen.findByRole("switch", {
      name: "autoUpdate.toggle",
    });
    expect(toggle).toBeEnabled();
    expect(toggle).toHaveAttribute("aria-checked", "true");

    await userEvent.click(
      screen.getByRole("button", { name: "settings.checkForUpdates" }),
    );
    const updateButton = await screen.findByRole("button", {
      name: "settings.updateTo:0.4.6",
    });
    expect(
      screen.queryByText("settings.portableUpdateHint"),
    ).not.toBeInTheDocument();

    await userEvent.click(updateButton);
    expect(mocks.settingsApi.installUpdateAndRestart).toHaveBeenCalledTimes(1);
    expect(mocks.settingsApi.openPortableUpdateDownload).not.toHaveBeenCalled();
  });

  it("falls back to R2 portable download link when portable self-update is unsupported", async () => {
    mocks.isPortable = true;
    mocks.status.supported = false;

    render(
      <UpdateProvider>
        <TabHarness showUpdate={true} />
      </UpdateProvider>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "settings.checkForUpdates" }),
    );
    const updateButton = await screen.findByRole("button", {
      name: "settings.updateTo:0.4.6",
    });
    expect(screen.getByText("settings.portableUpdateHint")).toBeInTheDocument();

    await userEvent.click(updateButton);
    expect(mocks.settingsApi.openPortableUpdateDownload).toHaveBeenCalledWith(
      "0.4.6",
    );
    expect(mocks.settingsApi.installUpdateAndRestart).not.toHaveBeenCalled();
  });
});
