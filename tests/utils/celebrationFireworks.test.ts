import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  launchCelebrationFireworks,
  stopCelebrationFireworks,
} from "@/utils/celebrationFireworks";

function createMockContext2D(): CanvasRenderingContext2D {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
  } as unknown as CanvasRenderingContext2D;
}

describe("celebrationFireworks", () => {
  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    stopCelebrationFireworks();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("creates celebration canvas with variant and cleans it up on stop", () => {
    const ctx = createMockContext2D();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });

    launchCelebrationFireworks("paid");

    const canvas = document.getElementById(
      "oioi-celebration-canvas",
    ) as HTMLCanvasElement | null;
    expect(canvas).not.toBeNull();
    expect(canvas?.dataset.celebrationVariant).toBe("paid");
    expect(ctx.setTransform).toHaveBeenCalled();

    stopCelebrationFireworks();
    expect(document.getElementById("oioi-celebration-canvas")).toBeNull();
  });

  it("supports new_plan variant including the centered starburst wave", () => {
    vi.useFakeTimers();
    const ctx = createMockContext2D();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });

    launchCelebrationFireworks("new_plan");

    const canvas = document.getElementById(
      "oioi-celebration-canvas",
    ) as HTMLCanvasElement | null;
    expect(canvas).not.toBeNull();
    expect(canvas?.dataset.celebrationVariant).toBe("new_plan");
    expect(canvas?.style.zIndex).toBe("9999");

    vi.advanceTimersByTime(400);
    stopCelebrationFireworks();
    expect(document.getElementById("oioi-celebration-canvas")).toBeNull();
  });

  it("does not create canvas when prefers-reduced-motion is enabled", () => {
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });

    launchCelebrationFireworks("group_done");

    expect(document.getElementById("oioi-celebration-canvas")).toBeNull();
    expect(getContextSpy).not.toHaveBeenCalled();
  });

  it("fails silently without leaving a canvas when 2D context is unavailable", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });

    expect(() => launchCelebrationFireworks("paid")).not.toThrow();
    expect(document.getElementById("oioi-celebration-canvas")).toBeNull();
  });
});
