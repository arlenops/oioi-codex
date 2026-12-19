import {
  oioiAccountApi,
  type OiOiDesktopLaunchResult,
} from "@/lib/api/oioiAccount";
import { toast } from "@/lib/toast";
import { extractErrorMessage } from "@/utils/errorUtils";

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

export function handleDesktopLaunchOutcome(
  result: OiOiDesktopLaunchResult,
  t: TranslateFn,
  onNeedsRestart: (appName: string, detail?: string | null) => void,
): void {
  const app = result.appName?.trim() || "ChatGPT";
  switch (result.outcome) {
    case "launchedZhVerified":
      toast.success(t("oioiAccount.launchAppZhSuccess", { app }));
      return;
    case "reusedZhSession":
      toast.success(t("oioiAccount.launchAppZhReused", { app }));
      return;
    case "launchedZhPending":
      toast.info(t("oioiAccount.launchAppZhPending", { app }));
      return;
    case "alreadyRunningNeedsRestart":
      onNeedsRestart(app, result.detail);
      return;
    case "launchedNormal":
    default:
      toast.success(t("oioiAccount.launchAppSuccess", { app }));
  }
}

export async function restartCodexDesktop(t: TranslateFn): Promise<void> {
  try {
    const res = await oioiAccountApi.openDesktopApp({ forceRestart: true });
    handleDesktopLaunchOutcome(res, t, () => undefined);
  } catch (error) {
    toast.error(
      t("sessionManager.restartCodexFailed", {
        defaultValue: "重启 Codex 客户端失败：{{error}}",
        error:
          extractErrorMessage(error) ||
          t("common.unknown", { defaultValue: "未知" }),
      }),
    );
  }
}
