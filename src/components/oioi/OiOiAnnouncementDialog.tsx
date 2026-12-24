import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { Megaphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useNewLayoutNoticePending } from "@/components/shell/NewLayoutDialog";
import { resolveUiLang } from "@/components/oioi/subscriptionFormat";
import {
  oioiAccountApi,
  type OiOiPortalBroadcast,
} from "@/lib/api/oioiAccount";
import {
  markAnnouncementSeen,
  pickUnseenAnnouncement,
} from "@/lib/oioiAnnouncement";
import { useSettingsQuery } from "@/lib/query";
import {
  WHATS_NEW_ENTRIES,
  entriesSince,
  isNewerThanSeen,
} from "@/lib/whatsNew";

export const ANNOUNCEMENT_CHECK_INTERVAL_MS = 5 * 60 * 1000;

function formatAnnouncementTime(
  iso: string | null | undefined,
  locale: string,
): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface OiOiAnnouncementDialogProps {
  open: boolean;
  announcement: OiOiPortalBroadcast | null;
  onClose: () => void;
  onViewAll?: () => void;
}

export function OiOiAnnouncementDialog({
  open,
  announcement,
  onClose,
  onViewAll,
}: OiOiAnnouncementDialogProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
  const dateLocale = uiLang === "en" ? "en-US" : "zh-CN";

  if (!announcement) return null;

  const title = announcement.title.trim() || t("oioiAnnouncement.defaultTitle");
  const formattedTime = formatAnnouncementTime(
    announcement.createdAt,
    dateLocale,
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        className="max-w-lg"
        zIndex="top"
        aria-describedby={undefined}
      >
        <DialogHeader className="gap-2.5 pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
              <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
              {t("oioiAnnouncement.badge")}
            </span>
            {formattedTime ? (
              <span className="text-[11px] tabular-nums text-fg-2">
                {formattedTime}
              </span>
            ) : null}
          </div>
          <DialogTitle className="leading-snug">{title}</DialogTitle>
        </DialogHeader>

        {/* 使用 flex-auto 而非 flex-1：DialogContent 为 h-fit，WebKit 下 flex-basis: 0% 会把正文高度压扁为 0 */}
        <div className="min-h-0 flex-auto overflow-y-auto px-6 py-3">
          <div className="rounded-2xl border border-black/[0.06] bg-subtle/60 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <p className="m-0 whitespace-pre-wrap break-words text-sm leading-relaxed text-fg-1">
              {announcement.content}
            </p>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {onViewAll ? (
            <Button variant="outline" onClick={onViewAll}>
              {t("oioiAnnouncement.viewAll")}
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={onClose}>{t("oioiAnnouncement.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ActiveAnnouncementSnapshot {
  announcement: OiOiPortalBroadcast;
  origin: string;
  broadcasts: OiOiPortalBroadcast[];
}

export interface OiOiAnnouncementNoticeProps {
  enabled: boolean;
  originHint?: string;
  unreadPortalCount?: number;
  onUnreadPortalCountChange?: (count: number) => void;
  onViewAllAnnouncements?: () => void;
}

/**
 * 公告自动调度组件：
 * - 仅在已登录且启动期弹窗（首次欢迎 / 界面改版 / 更新摘要）均完成后拉取站内信广播；
 * - 仅展示本地缓存尚未记录的最新 1 条公告；
 * - 关闭弹窗仅写本地 localStorage，绝不调用 markPortalInboxRead()。
 */
export function OiOiAnnouncementNotice({
  enabled,
  originHint,
  unreadPortalCount = 0,
  onUnreadPortalCountChange,
  onViewAllAnnouncements,
}: OiOiAnnouncementNoticeProps) {
  const { data: settings } = useSettingsQuery();
  const newLayoutPending = useNewLayoutNoticePending(settings);
  const { data: currentVersion, isLoading: versionLoading } = useQuery({
    queryKey: ["app-version"],
    queryFn: () => getVersion(),
    staleTime: Infinity,
  });

  const whatsNewPending = useMemo(() => {
    if (!currentVersion || !settings) return false;
    const seen = settings.whatsNewSeenVersion;
    return (
      isNewerThanSeen(currentVersion, seen) &&
      entriesSince(WHATS_NEW_ENTRIES, seen, currentVersion).length > 0
    );
  }, [currentVersion, settings]);

  const readyToCheck =
    enabled &&
    settings != null &&
    settings.firstRunNoticeConfirmed === true &&
    newLayoutPending === false &&
    !versionLoading &&
    !whatsNewPending;

  const [active, setActive] = useState<ActiveAnnouncementSnapshot | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const hasCheckedInitialRef = useRef(false);
  const lastCheckedAtRef = useRef(0);
  const lastUnreadSignalRef = useRef(unreadPortalCount);
  const dialogOpenRef = useRef(dialogOpen);
  dialogOpenRef.current = dialogOpen;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const checkAnnouncements = useCallback(async () => {
    if (!mountedRef.current || inFlightRef.current || dialogOpenRef.current) {
      return;
    }
    inFlightRef.current = true;
    lastCheckedAtRef.current = Date.now();
    try {
      const inbox = await oioiAccountApi.getPortalInbox();
      if (!mountedRef.current) return;

      if (
        typeof inbox.unreadCount === "number" &&
        Number.isFinite(inbox.unreadCount)
      ) {
        // 先同步本地 ref 再通知父组件，避免 unreadPortalCount 回流触发二次请求
        lastUnreadSignalRef.current = inbox.unreadCount;
        onUnreadPortalCountChange?.(inbox.unreadCount);
      }

      const effectiveOrigin = inbox.origin || originHint;
      const unseen = pickUnseenAnnouncement(
        inbox.broadcasts ?? [],
        effectiveOrigin,
      );
      if (unseen && !dialogOpenRef.current) {
        setActive({
          announcement: unseen,
          origin: effectiveOrigin ?? "",
          broadcasts: inbox.broadcasts ?? [],
        });
        setDialogOpen(true);
      }
    } catch {
      // 网络或接口异常静默忽略，不弹 toast、不写本地缓存
    } finally {
      inFlightRef.current = false;
    }
  }, [onUnreadPortalCountChange, originHint]);

  // 登出或禁用时复位内部状态
  useEffect(() => {
    if (enabled) return;
    hasCheckedInitialRef.current = false;
    lastCheckedAtRef.current = 0;
    lastUnreadSignalRef.current = 0;
    setDialogOpen(false);
    setActive(null);
  }, [enabled]);

  // 触发点 1：首次就绪时检查一次
  useEffect(() => {
    if (!readyToCheck || hasCheckedInitialRef.current) return;
    hasCheckedInitialRef.current = true;
    void checkAnnouncements();
  }, [readyToCheck, checkAnnouncements]);

  // 触发点 2：会话运行期间未读数升高时立即检查
  useEffect(() => {
    const prev = lastUnreadSignalRef.current;
    lastUnreadSignalRef.current = unreadPortalCount;
    if (
      readyToCheck &&
      hasCheckedInitialRef.current &&
      unreadPortalCount > prev &&
      !dialogOpenRef.current
    ) {
      void checkAnnouncements();
    }
  }, [readyToCheck, unreadPortalCount, checkAnnouncements]);

  // 触发点 3：低频定时检查 + 窗口回到前台节流检查
  useEffect(() => {
    if (!readyToCheck) return;

    const maybeCheck = () => {
      if (
        dialogOpenRef.current ||
        document.visibilityState !== "visible" ||
        Date.now() - lastCheckedAtRef.current < ANNOUNCEMENT_CHECK_INTERVAL_MS
      ) {
        return;
      }
      void checkAnnouncements();
    };

    const timer = window.setInterval(
      maybeCheck,
      ANNOUNCEMENT_CHECK_INTERVAL_MS,
    );
    window.addEventListener("focus", maybeCheck);
    document.addEventListener("visibilitychange", maybeCheck);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", maybeCheck);
      document.removeEventListener("visibilitychange", maybeCheck);
    };
  }, [readyToCheck, checkAnnouncements]);

  const dismissCurrent = useCallback(() => {
    if (active) {
      markAnnouncementSeen(
        active.origin,
        active.announcement,
        active.broadcasts,
      );
    }
    setDialogOpen(false);
  }, [active]);

  const handleViewAll = useCallback(() => {
    dismissCurrent();
    onViewAllAnnouncements?.();
  }, [dismissCurrent, onViewAllAnnouncements]);

  if (!active) return null;

  return (
    <OiOiAnnouncementDialog
      open={dialogOpen}
      announcement={active.announcement}
      onClose={dismissCurrent}
      onViewAll={onViewAllAnnouncements ? handleViewAll : undefined}
    />
  );
}
