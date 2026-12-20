import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CODEX_TUTORIAL_CHAPTERS,
  CODEX_TUTORIAL_POSTER_PATH,
  OiOiCodexTutorialDialog,
} from "@/components/oioi/OiOiCodexTutorialDialog";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string) => key,
      i18n: { language: "zh", resolvedLanguage: "zh" },
    }),
  };
});

describe("OiOiCodexTutorialDialog", () => {
  let playSpy: ReturnType<typeof vi.spyOn>;
  let pauseSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    playSpy = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);
    pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    playSpy.mockRestore();
    pauseSpy.mockRestore();
  });

  it("renders poster video, chapter buttons, captions toggle, and handles play/seek/ended/close", async () => {
    const { rerender } = render(
      <OiOiCodexTutorialDialog open={true} onOpenChange={vi.fn()} />,
    );

    expect(
      screen.getByText("oioiAccount.codexTutorialDialogTitle"),
    ).toBeInTheDocument();

    const playBtn = screen.getByRole("button", {
      name: "oioiAccount.codexTutorialPlayButton",
    });
    expect(playBtn).toBeInTheDocument();

    const video = document.querySelector("video") as HTMLVideoElement | null;
    expect(video).not.toBeNull();
    expect(video?.getAttribute("poster")).toBe(CODEX_TUTORIAL_POSTER_PATH);

    for (const chapter of CODEX_TUTORIAL_CHAPTERS) {
      expect(
        screen.getByRole("button", { name: chapter.label }),
      ).toBeInTheDocument();
    }

    const captionsToggle = screen.getByRole("button", {
      name: "oioiAccount.codexTutorialSubtitlesOn",
    });
    expect(captionsToggle).toHaveAttribute("aria-pressed", "true");

    // Start playback and hide cover on playing
    fireEvent.click(playBtn);
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    fireEvent.playing(video!);
    expect(
      screen.queryByRole("button", {
        name: "oioiAccount.codexTutorialPlayButton",
      }),
    ).not.toBeInTheDocument();

    // Jump to 「选模型」 (17.6s) -> highlights chapter and updates subtitle cue
    const modelChapterBtn = screen.getByRole("button", { name: "选模型" });
    fireEvent.click(modelChapterBtn);
    await waitFor(() => {
      expect(video!.currentTime).toBe(17.6);
      expect(playSpy).toHaveBeenCalledTimes(2);
    });
    expect(modelChapterBtn).toHaveAttribute("data-active", "true");
    expect(screen.getByTestId("codex-tutorial-subtitle").textContent).toBe(
      "点右下角，再点滑杆上方的模型名。",
    );

    // Toggle captions off and back on
    fireEvent.click(captionsToggle);
    expect(captionsToggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("codex-tutorial-subtitle").textContent).toBe("");
    fireEvent.click(captionsToggle);
    expect(captionsToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("codex-tutorial-subtitle").textContent).toBe(
      "点右下角，再点滑杆上方的模型名。",
    );

    // Video ended brings back replay cover
    fireEvent.ended(video!);
    expect(
      screen.getByRole("button", {
        name: "oioiAccount.codexTutorialReplayButton",
      }),
    ).toBeInTheDocument();

    // Closing dialog pauses video
    pauseSpy.mockClear();
    rerender(<OiOiCodexTutorialDialog open={false} onOpenChange={vi.fn()} />);
    expect(pauseSpy).toHaveBeenCalled();
  });
});
