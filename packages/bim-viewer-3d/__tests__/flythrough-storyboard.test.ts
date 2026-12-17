import { createFlythroughSampler, flythroughSchema, type Flythrough } from "@permitzip/bim-kernel";
import { drawFlythroughOverlay, flythroughTimeline, loadFlythroughSoundtrack } from "../src/flythrough-storyboard";

/** A 2D context stand-in that records what the overlay paints. */
function recordingContext() {
  const texts: string[] = [];
  const fills: { style: string; rect: [number, number, number, number] }[] = [];
  const ctx = {
    font: "",
    fillStyle: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    save() {},
    restore() {},
    measureText: (s: string) => ({ width: s.length * 10 }),
    fillText(s: string) {
      texts.push(s);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      fills.push({ style: String(ctx.fillStyle), rect: [x, y, w, h] });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, fills };
}

const flythrough: Flythrough = flythroughSchema.parse({
  fps: 24,
  shots: [
    { timeSec: 0, eyeMm: { x: 0, y: -40000, z: 30000 }, targetMm: { x: 0, y: 0, z: 0 }, holdSec: 1, caption: "Aerial approach" },
    { timeSec: 4, eyeMm: { x: 0, y: -10000, z: 5000 }, targetMm: { x: 0, y: 0, z: 3000 }, caption: "Fitness overlooks the pool deck" },
  ],
  titleCards: [
    { title: "Riverside Commons", subtitle: "Synthetic presentation", durationSec: 2, atShot: 0 },
    { title: "Thank you", durationSec: 2, atShot: 2 },
  ],
});

describe("flythrough storyboard overlay", () => {
  it("paints the opening title card on a full-frame paper card", () => {
    const sampler = createFlythroughSampler(flythrough);
    const { ctx, texts, fills } = recordingContext();
    drawFlythroughOverlay(ctx, sampler.sample(0.5), 1920, 1080);
    expect(texts).toEqual(["Riverside Commons", "Synthetic presentation"]);
    expect(fills[0]).toEqual({ style: "rgba(250, 249, 246, 1)", rect: [0, 0, 1920, 1080] });
  });

  it("paints the caption as a lower-third band once the camera arrives", () => {
    const sampler = createFlythroughSampler(flythrough);
    const { ctx, texts, fills } = recordingContext();
    const frame = sampler.sample(2.5);
    expect(frame.titleCard).toBeUndefined();
    drawFlythroughOverlay(ctx, frame, 1920, 1080);
    expect(texts).toEqual(["Aerial approach"]);
    const band = fills[0]!;
    expect(band.rect[1]).toBeGreaterThan(1080 / 2);
    expect(band.style.startsWith("rgba(250, 249, 246,")).toBe(true);
  });

  it("wraps a long caption to two lines with an ellipsis", () => {
    const { ctx, texts } = recordingContext();
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    drawFlythroughOverlay(ctx, { timeSec: 0, shotIndex: 0, pose: { eye: [0, 0, 1], target: [0, 1, 1], fovDeg: 50 }, caption: { text: long, opacity: 1 } } as never, 1280, 720);
    expect(texts).toHaveLength(2);
    expect(texts[1]!.endsWith("…")).toBe(true);
  });

  it("times the video to the storyboard, cards and holds included", () => {
    const timeline = flythroughTimeline(flythrough);
    expect(timeline.fps).toBe(24);
    expect(timeline.durationSec).toBe(2 + 1 + 4 + 2);
  });

  it("reports a soundtrack problem in words when the browser has no Web Audio", async () => {
    const result = await loadFlythroughSoundtrack({ uri: "https://media.example.com/theme.ogg" });
    expect("problem" in result && result.problem).toMatch(/exported without its soundtrack/);
  });
});
