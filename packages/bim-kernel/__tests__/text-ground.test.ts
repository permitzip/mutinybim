import { inkGreyTextOnFills } from "../src/drawing/text-ground";
import type { Primitive } from "../src/drawing/sheet";

const square = (size: number, grey: number, color?: string): Primitive => ({
  kind: "fill", grey, ...(color ? { color } : {}),
  points: [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }, { x: 0, y: size }],
});
const label = (over: Partial<Extract<Primitive, { kind: "text" }>> = {}): Primitive => ({ kind: "text", at: { x: 10, y: 10 }, text: "L-1", size: 2, anchor: "middle", tone: "halftone", ...over });
const toneAfter = (...prims: Primitive[]) => {
  const last = inkGreyTextOnFills(prims).at(-1)!;
  return last.kind === "text" ? (last.tone ?? "ink") : undefined;
};

describe("grey labels on fills", () => {
  it("print in ink where the fill is too dark for grey", () => {
    expect(toneAfter(square(20, 0.8), label())).toBe("ink");
    expect(toneAfter(square(20, 1, "#9caddb"), label())).toBe("ink");
  });

  it("stay grey on paper, on a pale fill, beside a fill and over a masked ground", () => {
    expect(toneAfter(label())).toBe("halftone");
    expect(toneAfter(square(20, 0.95), label())).toBe("halftone");
    expect(toneAfter(square(5, 0.5), label())).toBe("halftone");
    expect(toneAfter(square(20, 0.5), label({ mask: true }))).toBe("halftone");
  });

  it("go by the topmost fill drawn before them", () => {
    expect(toneAfter(square(20, 0.5), square(20, 1), label())).toBe("halftone");
    expect(inkGreyTextOnFills([label(), square(20, 0.5)])[0]).toMatchObject({ tone: "halftone" });
  });

  it("stay as they are where black would not read either", () => {
    expect(toneAfter(square(20, 0.2), label())).toBe("halftone");
  });
});
