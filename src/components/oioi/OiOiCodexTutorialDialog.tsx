import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Play, RotateCcw, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export const CODEX_TUTORIAL_VIDEO_PATH =
  "./tutorials/codex-getting-started.mp4";
export const CODEX_TUTORIAL_POSTER_PATH =
  "./tutorials/codex-getting-started-poster.webp";

export const CODEX_TUTORIAL_CUES: ReadonlyArray<readonly [number, string]> = [
  [0.0, "在启动器右下方，点击「环境检测」。"],
  [3.15, "启动前，先安装 ChatGPT 桌面端，确认这里显示「已就绪」。"],
  [7.65, "使用客户端需要可用额度，额度不足时点击「充值」。"],
  [12.15, "点击「立即开始」。"],
  [14.0, "进入客户端，点击左上角的「新建对话」。"],
  [17.6, "点右下角，再点滑杆上方的模型名。"],
  [20.25, "从列表中选择需要的模型。"],
  [23.3, "向右拖动滑块，把思考强度调到「高」。"],
  [27.6, "输入任务，写清具体要求，再点向上箭头发送。"],
];

export const CODEX_TUTORIAL_CHAPTERS: ReadonlyArray<{
  start: number;
  label: string;
}> = [
  { start: 0, label: "环境检测" },
  { start: 7.65, label: "充值" },
  { start: 12.15, label: "立即开始" },
  { start: 14, label: "新建对话" },
  { start: 17.6, label: "选模型" },
  { start: 23.3, label: "调强度" },
  { start: 27.6, label: "发送任务" },
];

export interface OiOiCodexTutorialDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function findCueIndex(currentTime: number): number {
  let idx = 0;
  while (
    idx + 1 < CODEX_TUTORIAL_CUES.length &&
    CODEX_TUTORIAL_CUES[idx + 1][0] <= currentTime
  ) {
    idx += 1;
  }
  return idx;
}

function findChapterIndex(currentTime: number): number {
  let idx = 0;
  while (
    idx + 1 < CODEX_TUTORIAL_CHAPTERS.length &&
    CODEX_TUTORIAL_CHAPTERS[idx + 1].start <= currentTime
  ) {
    idx += 1;
  }
  return idx;
}

export function OiOiCodexTutorialDialog({
  open,
  onOpenChange,
}: OiOiCodexTutorialDialogProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoSrc, setVideoSrc] = useState<string>(CODEX_TUTORIAL_VIDEO_PATH);
  const [coverHidden, setCoverHidden] = useState(false);
  const [ended, setEnded] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [captionText, setCaptionText] = useState<string>("");

  const syncFromVideo = useCallback(
    (forceCue = false) => {
      const video = videoRef.current;
      const currentTime = video?.currentTime ?? 0;
      const cueIdx = findCueIndex(currentTime);
      const chapterIdx = findChapterIndex(currentTime);
      setActiveChapterIdx(chapterIdx);
      if (forceCue || hasStarted) {
        setCaptionText(CODEX_TUTORIAL_CUES[cueIdx][1]);
      }
    },
    [hasStarted],
  );

  // Use Blob URL when available so macOS WKWebView can seek MP4 without 206 Range issues.
  useEffect(() => {
    if (!open) {
      videoRef.current?.pause();
      return;
    }

    setCoverHidden(false);
    setEnded(false);
    setHasStarted(false);
    setShowCaptions(true);
    setActiveChapterIdx(0);
    setCaptionText("");

    let cancelled = false;
    let objectUrl: string | null = null;

    if (
      typeof fetch === "function" &&
      typeof URL !== "undefined" &&
      typeof URL.createObjectURL === "function"
    ) {
      fetch(CODEX_TUTORIAL_VIDEO_PATH)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.blob();
        })
        .then((blob) => {
          if (cancelled) return;
          objectUrl = URL.createObjectURL(blob);
          setVideoSrc(objectUrl);
        })
        .catch(() => {
          if (!cancelled) {
            setVideoSrc(CODEX_TUTORIAL_VIDEO_PATH);
          }
        });
    } else {
      setVideoSrc(CODEX_TUTORIAL_VIDEO_PATH);
    }

    return () => {
      cancelled = true;
      videoRef.current?.pause();
      if (objectUrl && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [open]);

  const jumpAndPlay = useCallback(
    async (timeSeconds: number) => {
      const video = videoRef.current;
      setHasStarted(true);
      setEnded(false);
      setActiveChapterIdx(findChapterIndex(timeSeconds));
      setCaptionText(CODEX_TUTORIAL_CUES[findCueIndex(timeSeconds)][1]);

      if (!video) return;
      try {
        video.currentTime = timeSeconds;
      } catch {
        // Ignore seek errors on unready media elements in tests/restricted webviews
      }

      try {
        await video.play();
      } catch {
        setCoverHidden(true);
        setCaptionText(t("oioiAccount.codexTutorialPlayFallback"));
      }
    },
    [t],
  );

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "BUTTON" || target?.tagName === "VIDEO") {
        return;
      }
      event.preventDefault();
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) {
        void jumpAndPlay(video.ended ? 0 : video.currentTime);
      } else {
        video.pause();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [jumpAndPlay, open]);

  const displayedCaption = showCaptions
    ? hasStarted
      ? captionText
      : t("oioiAccount.codexTutorialDialogSubtitle")
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] w-[calc(100%-24px)] max-w-[960px] flex-col gap-0 overflow-hidden rounded-[22px] border border-white/10 bg-[#050d1c] p-0 text-[#eef6ff] shadow-2xl [&>button]:hidden">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#071327] px-5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#73f7db]/15 text-[#73f7db]">
              <Play className="h-3.5 w-3.5 fill-current" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="truncate text-sm font-semibold text-[#eef6ff]">
                {t("oioiAccount.codexTutorialDialogTitle")}
              </DialogTitle>
              <DialogDescription className="truncate text-[11px] text-[#8da8cb]">
                {t("oioiAccount.codexTutorialDialogSubtitle")}
              </DialogDescription>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("oioiAccount.codexTutorialCloseAria")}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/[0.07] text-[#bbcee7] transition-colors hover:bg-white/[0.14] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 16:9 Stage */}
        <div className="relative aspect-video w-full overflow-hidden bg-[#091325]">
          <video
            ref={videoRef}
            src={videoSrc}
            poster={CODEX_TUTORIAL_POSTER_PATH}
            preload="auto"
            playsInline
            controls
            className="block h-full w-full"
            onPlaying={() => {
              setHasStarted(true);
              setEnded(false);
              setCoverHidden(true);
              syncFromVideo(true);
            }}
            onTimeUpdate={() => syncFromVideo()}
            onSeeked={() => syncFromVideo()}
            onEnded={() => {
              setEnded(true);
              setCoverHidden(false);
            }}
          />

          {!coverHidden ? (
            <div className="absolute inset-0 grid place-content-center bg-gradient-to-b from-transparent via-[#04102b]/25 to-[#030a1c]/55">
              <button
                type="button"
                onClick={() => void jumpAndPlay(0)}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#73f7db] px-6 py-3 text-base font-semibold text-[#07192c] shadow-[0_8px_30px_rgba(4,39,70,0.45)] transition-colors hover:bg-white hover:text-[#07192c]"
              >
                {ended ? (
                  <RotateCcw className="h-4 w-4" strokeWidth={2.4} />
                ) : (
                  <Play className="h-4 w-4 fill-current" />
                )}
                <span>
                  {ended
                    ? t("oioiAccount.codexTutorialReplayButton")
                    : t("oioiAccount.codexTutorialPlayButton")}
                </span>
              </button>
            </div>
          ) : null}
        </div>

        {/* Fixed-height Subtitle Strip */}
        <div
          data-testid="codex-tutorial-subtitle"
          className="flex h-11 shrink-0 items-center justify-center bg-[#0a1830] px-4 text-center text-[15px] tracking-[0.02em] text-[#eef4ff]"
        >
          {displayedCaption}
        </div>

        {/* Chapter Jump Bar */}
        <nav
          aria-label={t("oioiAccount.codexTutorialJumpTo")}
          className="flex shrink-0 flex-wrap items-center gap-1.5 bg-[#071327] px-3 py-2.5"
        >
          <span className="hidden px-2 text-xs text-[#8da8cb] sm:inline">
            {t("oioiAccount.codexTutorialJumpTo")}
          </span>
          {CODEX_TUTORIAL_CHAPTERS.map((chapter, idx) => {
            const isActive = idx === activeChapterIdx;
            return (
              <button
                key={chapter.label}
                type="button"
                data-active={isActive ? "true" : "false"}
                onClick={() => void jumpAndPlay(chapter.start)}
                className={cn(
                  "cursor-pointer whitespace-nowrap rounded-full px-3 py-1.5 text-xs transition-colors",
                  isActive
                    ? "bg-[#193453] font-medium text-[#80f5de]"
                    : "text-[#bbcee7] hover:bg-[#193453] hover:text-[#80f5de]",
                )}
              >
                {chapter.label}
              </button>
            );
          })}

          <button
            type="button"
            aria-pressed={showCaptions}
            onClick={() => setShowCaptions((prev) => !prev)}
            className={cn(
              "ml-auto cursor-pointer whitespace-nowrap rounded-full px-3 py-1.5 text-xs transition-colors",
              showCaptions
                ? "bg-[#193453] text-[#80f5de]"
                : "text-[#bbcee7] hover:bg-[#193453] hover:text-[#80f5de]",
            )}
          >
            {showCaptions
              ? t("oioiAccount.codexTutorialSubtitlesOn")
              : t("oioiAccount.codexTutorialSubtitlesOff")}
          </button>
        </nav>
      </DialogContent>
    </Dialog>
  );
}
