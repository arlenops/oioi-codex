import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function readText(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

describe("macOS titlebar configuration", () => {
  it("hides the native window title and positions traffic lights for the 56px header", () => {
    const tauriConfig = JSON.parse(readText("src-tauri/tauri.conf.json"));
    const mainWindow = tauriConfig.app.windows.find(
      (win: { label?: string }) => win.label === "main",
    );

    expect(mainWindow).toBeDefined();
    expect(mainWindow.titleBarStyle).toBe("Overlay");
    expect(mainWindow.hiddenTitle).toBe(true);
    expect(mainWindow.trafficLightPosition).toEqual({ x: 18, y: 28 });
  });

  it("reserves 92px left padding on macOS headers for wider macOS 26 traffic lights", () => {
    expect(readText("src/components/shell/TopNavHeader.tsx")).toContain(
      "ps-[92px]",
    );
    expect(readText("src/components/oioi/OiOiAuthGateScreen.tsx")).toContain(
      "ps-[92px]",
    );
  });

  it("routes macOS main window title updates through configure_main_window_titlebar", () => {
    const libRs = readText("src-tauri/src/lib.rs");
    const startupStart = libRs.indexOf(
      "// 静默启动：根据设置决定是否显示主窗口",
    );
    expect(startupStart).toBeGreaterThan(-1);

    const startupBlock = libRs.slice(startupStart, startupStart + 600);
    expect(startupBlock).toContain('#[cfg(target_os = "macos")]');
    expect(startupBlock).toContain(
      "macos_tray_window::configure_main_window_titlebar(",
    );
    expect(startupBlock).toContain('#[cfg(not(target_os = "macos"))]');
  });
});
