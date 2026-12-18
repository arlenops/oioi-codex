import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OiOiQuickGuideDialog,
  computePopoverPosition,
  type QuickGuideTourTargetId,
} from "@/components/oioi/OiOiQuickGuideDialog";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (options && "current" in options && "total" in options) {
        return `${options.current}/${options.total}`;
      }
      if (options && "step" in options) {
        return `${key}:${options.step}`;
      }
      if (options && "app" in options) {
        return `${key}:${options.app}`;
      }
      return key;
    },
  }),
}));

function mockAnchorRect(
  el: HTMLElement,
  rect: { top: number; left: number; width: number; height: number },
) {
  el.scrollIntoView = vi.fn();
  el.getBoundingClientRect = () =>
    ({
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    }) as DOMRect;
}

function mountTourAnchors(
  targets: QuickGuideTourTargetId[],
  emptyModeSlot = false,
) {
  const created: HTMLElement[] = [];
  const rectMap: Record<
    QuickGuideTourTargetId,
    { top: number; left: number; width: number; height: number }
  > = {
    "oioi-mode-tabs": { top: 64, left: 320, width: 280, height: 40 },
    "oioi-quota-card": { top: 140, left: 24, width: 600, height: 300 },
    "oioi-model-selector": { top: 200, left: 660, width: 410, height: 70 },
    "oioi-feature-switches": { top: 290, left: 660, width: 410, height: 52 },
    "oioi-launch-actions": { top: 360, left: 660, width: 410, height: 84 },
    "oioi-compute-mode": { top: 470, left: 24, width: 1050, height: 140 },
  };

  for (const id of targets) {
    const el = document.createElement("div");
    el.setAttribute("data-tour", id);
    if (id === "oioi-mode-tabs" && !emptyModeSlot) {
      const child = document.createElement("span");
      child.textContent = "tabs";
      el.appendChild(child);
    }
    mockAnchorRect(el, rectMap[id]);
    document.body.appendChild(el);
    created.push(el);
  }
  return created;
}

describe("computePopoverPosition", () => {
  it("picks bottom, top, right, left, and center fallback placements safely", () => {
    const viewport = { width: 1120, height: 720 };
    const card = { width: 348, height: 240 };

    expect(computePopoverPosition(null, card, viewport).placement).toBe(
      "center",
    );

    expect(
      computePopoverPosition(
        { top: 60, left: 300, width: 280, height: 44 },
        card,
        viewport,
      ).placement,
    ).toBe("bottom");

    expect(
      computePopoverPosition(
        { top: 560, left: 300, width: 280, height: 120 },
        card,
        viewport,
      ).placement,
    ).toBe("top");

    expect(
      computePopoverPosition(
        { top: 180, left: 24, width: 580, height: 340 },
        card,
        viewport,
      ).placement,
    ).toBe("right");

    expect(
      computePopoverPosition(
        { top: 180, left: 500, width: 580, height: 340 },
        card,
        viewport,
      ).placement,
    ).toBe("left");

    expect(
      computePopoverPosition(
        { top: 20, left: 20, width: 1080, height: 680 },
        card,
        viewport,
      ).placement,
    ).toBe("center");
  });
});

describe("OiOiQuickGuideDialog", () => {
  let anchors: HTMLElement[] = [];

  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 1120,
    });
    Object.defineProperty(window, "innerHeight", {
      writable: true,
      configurable: true,
      value: 720,
    });
  });

  afterEach(() => {
    cleanup();
    for (const el of anchors) {
      el.remove();
    }
    anchors = [];
    vi.clearAllMocks();
  });

  it("renders spotlight ring, filters visible anchors, and supports full tour navigation", () => {
    anchors = mountTourAnchors([
      "oioi-mode-tabs",
      "oioi-quota-card",
      "oioi-model-selector",
      "oioi-feature-switches",
      "oioi-launch-actions",
      "oioi-compute-mode",
    ]);

    const onOpenChange = vi.fn();
    const onOpenModelConfig = vi.fn();
    const onOpenEnvCheck = vi.fn();

    const { rerender } = render(
      <OiOiQuickGuideDialog
        open={true}
        onOpenChange={onOpenChange}
        onOpenModelConfig={onOpenModelConfig}
        onOpenEnvCheck={onOpenEnvCheck}
        codexAppMode="route"
      />,
    );

    const dialog = screen.getByTestId("oioi-quick-guide-dialog");
    expect(dialog).toHaveAttribute("data-tour-step", "mode-tabs");
    expect(screen.getByText("1/6")).toBeInTheDocument();
    expect(screen.getByTestId("oioi-tour-spotlight-ring")).toBeInTheDocument();

    // Advance with Next button and ArrowRight keyboard shortcut
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quickGuideNext" }),
    );
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toHaveAttribute(
      "data-tour-step",
      "quota-card",
    );
    expect(screen.getByText("2/6")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toHaveAttribute(
      "data-tour-step",
      "model-selector",
    );
    expect(
      screen.getByText("oioiAccount.quickGuideTourModelDescRoute"),
    ).toBeInTheDocument();

    // Quick action inside model-selector step opens ModelConfig and closes tour
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quickGuideAddModel" }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onOpenModelConfig).toHaveBeenCalledTimes(1);

    // Jump directly to launch-actions step via dot button and test Env Check CTA
    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.quickGuideStepDotAria:5",
      }),
    );
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toHaveAttribute(
      "data-tour-step",
      "launch-actions",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quickGuideEnvCheck" }),
    );
    expect(onOpenEnvCheck).toHaveBeenCalledTimes(1);

    // Go back with ArrowLeft, then finish on final step
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toHaveAttribute(
      "data-tour-step",
      "feature-switches",
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.quickGuideStepDotAria:6",
      }),
    );
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toHaveAttribute(
      "data-tour-step",
      "compute-mode",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quickGuideFinish" }),
    );
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    // Closing and reopening resets back to step 1
    rerender(
      <OiOiQuickGuideDialog
        open={false}
        onOpenChange={onOpenChange}
        onOpenModelConfig={onOpenModelConfig}
        onOpenEnvCheck={onOpenEnvCheck}
      />,
    );
    rerender(
      <OiOiQuickGuideDialog
        open={true}
        onOpenChange={onOpenChange}
        onOpenModelConfig={onOpenModelConfig}
        onOpenEnvCheck={onOpenEnvCheck}
      />,
    );
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toHaveAttribute(
      "data-tour-step",
      "mode-tabs",
    );
  });

  it("skips empty mode-tabs and missing compute-mode anchors and closes on Escape or backdrop click", () => {
    anchors = mountTourAnchors(
      [
        "oioi-mode-tabs",
        "oioi-quota-card",
        "oioi-model-selector",
        "oioi-feature-switches",
        "oioi-launch-actions",
      ],
      true,
    );

    const onOpenChange = vi.fn();
    render(
      <OiOiQuickGuideDialog
        open={true}
        onOpenChange={onOpenChange}
        onOpenModelConfig={vi.fn()}
      />,
    );

    expect(screen.getByTestId("oioi-quick-guide-dialog")).toHaveAttribute(
      "data-tour-step",
      "quota-card",
    );
    expect(screen.getByText("1/4")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByTestId("oioi-quick-guide-backdrop"));
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });
});
