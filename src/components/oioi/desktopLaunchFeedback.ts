import type { OiOiDesktopLaunchResult } from "@/lib/api/oioiAccount";
import { toast } from "@/lib/toast";

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

export function handleDesktopLaunchOutcome(
  result: OiOiDesktopLaunchResult,
  t: TranslateFn,
  onNeedsRestart: (appName: string) => void,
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
      onNeedsRestart(app);
      return;
    case "launchedNormal":
    default:
      toast.success(t("oioiAccount.launchAppSuccess", { app }));
  }
}
