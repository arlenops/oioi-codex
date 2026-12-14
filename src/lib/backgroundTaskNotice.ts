import i18n from "@/i18n";
import { toast } from "@/lib/toast";
import { extractErrorMessage } from "@/utils/errorUtils";

/**
 * OiOi-Codex 自己在后台检查更新失败时，告诉用户是哪个请求、
 * 连的哪个域名、用来做什么。
 *
 * 防火墙弹窗只显示进程和 IP，应用这边又一声不吭，用户就只能猜「它在偷偷连什么」(#9911)。
 * 失败不阻塞启动（离线照常用），但要说一次：每类失败每次启动最多提示一次。
 */
export type BackgroundTask = "updateCheck";

const MUTE_KEY_PREFIX = "oioi-codex:backgroundTaskNotice:muted:";
const shownThisLaunch = new Set<BackgroundTask>();
const MAX_DETAIL_LENGTH = 300;

function isMuted(task: BackgroundTask): boolean {
  try {
    return localStorage.getItem(MUTE_KEY_PREFIX + task) === "1";
  } catch {
    return false;
  }
}

function mute(task: BackgroundTask) {
  try {
    localStorage.setItem(MUTE_KEY_PREFIX + task, "1");
  } catch {
    // 存不下就下次启动再提示，不影响使用
  }
}

/** 连接层失败（reqwest / 更新插件的原文）：原文又长又只有 URL，换成一句话，原文仍在日志里 */
const NETWORK_FAILURE =
  /error sending request|connect|tunnel|dns error|timed out|timeout/i;

function detailOf(error: unknown): string {
  const text = (extractErrorMessage(error) || String(error)).trim();
  if (NETWORK_FAILURE.test(text)) {
    return i18n.t("backgroundTask.networkError");
  }
  return text.length > MAX_DETAIL_LENGTH
    ? `${text.slice(0, MAX_DETAIL_LENGTH)}…`
    : text;
}

export function notifyBackgroundTaskFailed(
  task: BackgroundTask,
  error: unknown,
) {
  if (shownThisLaunch.has(task) || isMuted(task)) return;
  shownThisLaunch.add(task);

  const detail = detailOf(error);
  // 启动时可能正盖着别的对话框，给足时间看清楚、点按钮
  const common = { duration: 20000, closeButton: true } as const;

  toast.warning(i18n.t("backgroundTask.updateCheckFailed.title"), {
    ...common,
    description: i18n.t("backgroundTask.updateCheckFailed.description", {
      detail,
    }),
    action: {
      label: i18n.t("backgroundTask.mute"),
      onClick: () => mute(task),
    },
  });
}
