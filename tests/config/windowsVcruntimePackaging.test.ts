import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..");
const SCRIPT_PATH = path.join(ROOT, "scripts", "prepare-windows-vcruntime.ps1");
const RELEASE_YML = path.join(ROOT, ".github", "workflows", "release.yml");
const RELEASE_AGENT_YML = path.join(
  ROOT,
  ".github",
  "workflows",
  "release-agent.yml",
);

const REQUIRED_DLLS = [
  "vcruntime140.dll",
  "vcruntime140_1.dll",
  "msvcp140.dll",
];

describe("Windows VC++ runtime DLL packaging", () => {
  it("prepares verified x64/arm64 DLLs and ICE38-compliant WiX fragment with unique GUIDs", () => {
    const script = fs.readFileSync(SCRIPT_PATH, "utf8");

    for (const dll of REQUIRED_DLLS) {
      expect(script).toContain(dll);
    }

    // PE machine architecture validation for x64, arm64, and ARM64EC/ARM64X hybrid DLLs
    expect(script).toContain("0x8664");
    expect(script).toContain("0xAA64");
    expect(script).toContain("0xA641");
    expect(script).toContain("IsArm64Hybrid");
    expect(script).toContain("0xC8");
    expect(script).toContain("Test-PeMachineArch");
    expect(script).toContain("Test-VcRuntimeDllMatch");

    // WiX v3 fragment targeting INSTALLDIR with perUser ICE38 HKCU KeyPath
    expect(script).toContain('<DirectoryRef Id="INSTALLDIR">');
    expect(script).toContain('<ComponentGroup Id="VcRuntimeDlls">');
    expect(script).toContain('KeyPath="no" Checksum="yes"');
    expect(script).toContain(
      '<RegistryValue Root="HKCU" Key="Software\\$ProductName\\VcRuntime"',
    );
    expect(script).toContain('KeyPath="yes"');
    expect(script).toContain("src-tauri\\target\\vcruntime-dist\\$Arch");
    expect(script).toContain("vcruntime.wxs");
    expect(script).toContain("fragmentPaths      = @($wxsPath)");
    expect(script).toContain("tauri.vcruntime.conf.json");
    expect(script).toContain(
      "[System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)",
    );

    // Mandatory List parameters receive an initially empty collection
    const allowEmptyMatches = script.match(/\[AllowEmptyCollection\(\)\]/g);
    expect(allowEmptyMatches?.length ?? 0).toBeGreaterThanOrEqual(2);

    // Every PowerShell here-string terminator must stand alone at column 0
    expect(script).not.toContain('"@)');
    expect(script).not.toContain("'@)");
    const terminatorLines = script
      .split(/\r?\n/)
      .filter((line) => line.includes('"@') || line.includes("'@"));
    expect(terminatorLines.length).toBeGreaterThanOrEqual(2);
    for (const line of terminatorLines) {
      expect(line).toMatch(/^("@|'@)$/);
    }

    // All 12 fixed component GUIDs (2 editions × 2 arches × 3 DLLs) must be unique
    const guids =
      script.match(
        /[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/g,
      ) ?? [];
    expect(guids).toHaveLength(12);
    expect(new Set(guids).size).toBe(12);
  });

  it.each([
    ["release.yml", RELEASE_YML, "official"],
    ["release-agent.yml", RELEASE_AGENT_YML, "agent"],
  ])(
    "wires preparation script, overlay config, MSI verification, and portable bundling into %s",
    (_name, filePath, edition) => {
      const yml = fs.readFileSync(filePath, "utf8");

      expect(yml).toContain(
        `pwsh -File scripts/prepare-windows-vcruntime.ps1 -Arch $vcArch -Edition ${edition}`,
      );
      expect(yml).toContain(
        "src-tauri/target/vcruntime-dist/$vcArch/tauri.vcruntime.conf.json",
      );
      expect(yml).toContain("--config $vcConfig");
      expect(yml).toContain("SELECT `FileName` FROM `File`");

      for (const dll of REQUIRED_DLLS) {
        expect(yml).toContain(dll);
      }

      expect(yml).toContain(
        "Portable VC++ runtime DLLs bundled: $($requiredDlls -join ', ')",
      );
    },
  );
});
