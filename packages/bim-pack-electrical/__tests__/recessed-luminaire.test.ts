/** @jest-environment node */
import { builtinPartTypes, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import { ELECTRICAL_MATERIAL as material } from "../src/materials";
import { ELECTRICAL_LAMPS } from "../src/photometrics/lamps";

function lamps(familyName: string, geometry: PartTypeDefinition["geometry"]) {
  const b = new Building();
  b.place("fixture", "light", { voltage: 120, load_va: 30 }, "A", { x: 1000, y: 2000 });
  const part = b.el("fixture");
  const type = b.el("type-light");
  if (part.kind !== "part" || type.kind !== "part_type") throw new Error("missing fixture");
  const placed = { ...part, offsetMm: 2700, rotationDeg: 90 };
  return ELECTRICAL_LAMPS.read(placed, {
    ...b.head.elements,
    [part.id]: placed,
    [type.id]: { ...type, definition: { ...type.definition, familyName, typeName: "Office LED", geometry } },
  });
}

test("a direct/indirect pendant lights the lower diffuser behind the rails and louvers", () => {
  const result = lamps("Linear pendant", [
    { kind: "box", center: [0, 0, 40], size: [1200, 100, 4], material: material.luminaireDiffuser },
    { kind: "box", center: [0, 0, 20], size: [1200, 100, 36], material: material.luminaireHousing },
    { kind: "box", center: [0, -46.7, -5], size: [1200, 8.2, 5.2], material: material.luminaireHousing },
    { kind: "box", center: [0, 46.7, -5], size: [1200, 8.2, 5.2], material: material.luminaireHousing },
    { kind: "box", center: [0, 0, -5], size: [2, 84, 4], material: material.luminaireHousing },
    { kind: "box", center: [0, 0, 0], size: [1200, 84, 4], material: material.luminaireDiffuser },
  ]);
  expect(result).toHaveLength(1);
  expect(result?.[0]).toMatchObject({
    positionMm: [1000, 2000, 2697.75], apertureMm: [1198, 82], direction: [0, 0, -1], rotationDeg: 90,
  });
});

test("a rotated troffer follows the recessed lens center, clear of shallow trim", () => {
  expect(lamps("Troffer", [
    { kind: "box", center: [0, 0, 22], size: [600, 600, 40] },
    { kind: "box", center: [0, 294, -2.6], size: [600, 12, 1.2] },
    { kind: "box", center: [-15, 6, 0], size: [560, 580, 4], material: material.luminaireDiffuser },
  ])?.[0]).toMatchObject({ positionMm: [994, 1985, 2697.75], apertureMm: [558, 578] });
});

test("a lens with only rails below it needs no housing above", () => {
  expect(lamps("Linear pendant", [
    { kind: "box", center: [0, -46.7, -5], size: [1200, 8.2, 5.2] },
    { kind: "box", center: [0, 46.7, -5], size: [1200, 8.2, 5.2] },
    { kind: "box", center: [0, 0, 0], size: [1200, 84, 4], material: material.luminaireDiffuser },
  ])?.[0]).toMatchObject({ positionMm: [1000, 2000, 2697.75], apertureMm: [1198, 82] });
});

test("a suspension above an upper diffuser leaves the unmarked lower face in use", () => {
  expect(lamps("Linear pendant", [
    { kind: "box", center: [0, 0, 15], size: [900, 90, 30] },
    { kind: "box", center: [0, 0, 32], size: [1000, 100, 4], material: material.luminaireDiffuser },
    { kind: "box", center: [0, 0, 234], size: [4, 4, 400] },
  ])?.[0]).toMatchObject({ positionMm: [1000, 2000, 2696], apertureMm: [898, 88] });
});

test("a round tube is lit along its length, just below it, whichever way it lies", () => {
  const tube = (axis: "x" | "y" | "z") => lamps("Linear pendant", [{ kind: "cylinder", center: [0, 0, 60], radius: 50, height: 1200, axis, material: material.luminaireDiffuser }])?.[0];
  expect(tube("x")).toMatchObject({ positionMm: [1000, 2000, 2706], apertureMm: [1198, 98], apertureShape: "rect" });
  expect(tube("y")).toMatchObject({ positionMm: [1000, 2000, 2706], apertureMm: [98, 1198], apertureShape: "rect" });
  const cap = (x: number) => ({ kind: "cylinder", center: [x, 0, 60], radius: 52, height: 20, axis: "x" }) satisfies PartTypeDefinition["geometry"][number];
  expect(lamps("Linear pendant", [cap(-610), { kind: "cylinder", center: [0, 0, 60], radius: 50, height: 1200, axis: "x" }, cap(610)])?.[0]).toMatchObject({ positionMm: [1000, 2000, 2704], apertureMm: [1198, 98] });
  // Upright, as before.
  expect(tube("z")).toMatchObject({ positionMm: [1000, 2000, 2156], apertureMm: [98, 98], apertureShape: "round" });
});

test("a wall fixture is lit from its shallow round face or tube, not the plate or shallow housing behind it", () => {
  const wall = (geometry: PartTypeDefinition["geometry"]) => lamps("Wall sconce", geometry)?.[0]?.positionMm;
  const face: PartTypeDefinition["geometry"][number] = { kind: "cylinder", center: [0, 24, 0], radius: 100, height: 40, axis: "y" };
  const plate: PartTypeDefinition["geometry"][number] = { kind: "box", center: [0, 2, 0], size: [120, 4, 300] };
  expect(wall([plate, { ...face, material: material.luminaireDiffuser }])).toEqual([976, 2000, 2598]);
  expect(wall([plate, face])).toEqual([976, 2000, 2598]);
  expect(wall([
    { kind: "box", center: [0, 20, 0], size: [1220, 40, 100] },
    { kind: "cylinder", center: [0, 55, 0], radius: 12, height: 1200, axis: "x", material: material.luminaireDiffuser },
  ])).toEqual([945, 2000, 2686]);
  // A deeper bracket above a face with no lens material.
  expect(wall([{ kind: "box", center: [0, 30, 160], size: [40, 60, 20] }, face])).toEqual([976, 2000, 2598]);
});

test("a pole or bollard is lit from its round head, not the post that reaches above it", () => {
  const marked = { material: material.luminaireDiffuser };
  const shaft = { kind: "cylinder", center: [0, 0, 2600], radius: 60, height: 5200, axis: "z" } satisfies PartTypeDefinition["geometry"][number];
  const head = (x: number, lens = {}) => ({ kind: "cylinder", center: [x, 0, 5050], radius: 100, height: 600, axis: "x", ...lens }) satisfies PartTypeDefinition["geometry"][number];
  const light = { positionMm: [1000, 2500, 7646], apertureMm: [598, 198] };
  expect(lamps("Site pole light", [shaft, head(500)])?.[0]).toMatchObject(light);
  expect(lamps("Site pole light", [shaft, head(500, marked), head(-500, marked)])?.[0]).toMatchObject(light);
  // 120 mm below its top, where an upright one is lit, is inside this head.
  expect(lamps("Bollard", [
    { kind: "box", center: [0, 0, 450], size: [100, 100, 900] },
    { kind: "cylinder", center: [0, 0, 820], radius: 120, height: 300, axis: "x" },
  ])?.[0]).toMatchObject({ positionMm: [1000, 2000, 3396], apertureMm: [298, 238] });
});

test("a round part on its side doesn't move the light of the housing beside it", () => {
  const plate = (x: number) => ({ kind: "cylinder", center: [x, 0, 76.2], radius: 101.6, height: 12.7, axis: "x" }) satisfies PartTypeDefinition["geometry"][number];
  expect(lamps("Linear pendant", [{ kind: "box", center: [0, 0, 38.1], size: [1219.2, 76.2, 76.2] }, plate(-616), plate(616)])?.[0]?.positionMm).toEqual([1000, 2000, 2696]);
});

test("a round lens on its side that a housing covers is lit from below the housing", () => {
  const marked = { material: material.luminaireDiffuser };
  const tube = { kind: "cylinder", center: [0, 0, 50], radius: 40, height: 100, axis: "x", ...marked } satisfies PartTypeDefinition["geometry"][number];
  expect(lamps("Linear pendant", [tube, { kind: "box", center: [0, 0, 5], size: [100, 80, 10] }])?.[0]?.positionMm).toEqual([1000, 2000, 2696]);
  // In two halves.
  expect(lamps("Linear pendant", [tube, { kind: "box", center: [-25, 0, 5], size: [50, 80, 10] }, { kind: "box", center: [25, 0, 5], size: [50, 80, 10] }])?.[0]?.positionMm).toEqual([1000, 2000, 2696]);
  // A box under a third of it leaves its face in use.
  expect(lamps("Linear pendant", [{ ...tube, radius: 25 }, { kind: "box", center: [0, 0, 4.5], size: [40, 40, 10] }])?.[0]?.positionMm).toEqual([1000, 2000, 2724.75]);
  // Thin louvers hide little of it, wherever they fall.
  const louvers = Array.from({ length: 20 }, (_, i) => ({ kind: "box", center: [-570 + i * 60, 0, -15], size: [2, 100, 30] }) satisfies PartTypeDefinition["geometry"][number]);
  expect(lamps("Linear pendant", [{ ...tube, height: 1200 }, ...louvers])?.[0]?.positionMm).toEqual([1000, 2000, 2709.75]);
  // The plate behind it hangs lower without hiding it.
  expect(lamps("Wall sconce", [
    { kind: "box", center: [0, 60, 0], size: [220, 120, 140] },
    { kind: "cylinder", center: [0, 60, 0], radius: 50, height: 150, axis: "x", ...marked },
    { kind: "box", center: [0, 2, -60], size: [100, 4, 200] },
  ])?.[0]?.positionMm).toEqual([940, 2000, 2628]);
  // The head of a pole, at the height it had.
  expect(lamps("Site pole light", [
    { kind: "cylinder", center: [0, 0, 2450], radius: 60, height: 4900, axis: "z" },
    { kind: "box", center: [0, 300, 4900], size: [600, 500, 200] },
    { kind: "cylinder", center: [0, 300, 4920], radius: 40, height: 300, axis: "x" },
  ])?.[0]?.positionMm).toEqual([700, 2000, 7466]);
});

test("a wall light with two round heads is lit from one, not from the middle of the housing between them", () => {
  const head = (x: number) => ({ kind: "cylinder", center: [x, 60, 0], radius: 50, height: 100, axis: "y", material: material.luminaireDiffuser }) satisfies PartTypeDefinition["geometry"][number];
  expect(lamps("Wall sconce", [{ kind: "box", center: [0, 40, 0], size: [500, 80, 60] }, head(-300), head(300)])?.[0]).toMatchObject({ positionMm: [940, 1700, 2648], apertureMm: [98, 98] });
});

test("an exit sign with round heads on its front keeps its own depth and lights from its middle", () => {
  const combo = builtinPartTypes().find((t) => t.definition.typeName === "Lithonia Lighting ECRG RD M6")?.definition;
  if (!combo) throw new Error("missing exit combo");
  const [sign, heads] = lamps(`${combo.familyName} ${combo.typeName}`, combo.geometry) ?? [];
  // 2.05 in deep, from the product's sheet.
  expect(sign?.signDepthMm).toBeCloseTo(2.05 * 25.4, 6);
  // The red face stays on the 295.4 mm housing, clear of the brackets and heads beside it. The emergency light is as wide as it was.
  expect(sign?.apertureMm[0]).toBeCloseTo(271.402, 6);
  expect(heads?.apertureMm).toEqual([260, 64]);
  // Turned 90 degrees, so the sign's length runs along y.
  expect(heads?.positionMm[1]).toBeCloseTo(2000, 6);
  // Heads in front of the housing don't push the face out past them.
  const forward = lamps("Exit combo", [{ kind: "box", center: [0, 20, 90], size: [400, 40, 180] }, ...[-150, 150].map((x) => ({ kind: "cylinder", center: [x, 80, 50], radius: 30, height: 80, axis: "y" }) satisfies PartTypeDefinition["geometry"][number])])?.[0];
  expect(forward).toMatchObject({ positionMm: [980, 2000, 2790], signDepthMm: 40 });
  // A housing drawn in two pieces is one front, and a pin that doesn't show changes nothing.
  const half = (x: number) => ({ kind: "box", center: [x, 20, 75], size: [200, 40, 150] }) satisfies PartTypeDefinition["geometry"][number];
  const head1 = { kind: "cylinder", center: [150, 80, 20], radius: 30, height: 80, axis: "y" } satisfies PartTypeDefinition["geometry"][number];
  const pin = { kind: "cylinder", center: [-100, 20, 75], radius: 5, height: 20, axis: "x" } satisfies PartTypeDefinition["geometry"][number];
  for (const extra of [[], [head1]]) expect(lamps("Exit sign", [half(-100), half(100), ...extra])?.[0]).toMatchObject({ positionMm: [980, 2000, 2775], apertureMm: [376, 126], signDepthMm: 40 });
  expect(lamps("Exit sign", [half(-100), { kind: "box", center: [60, 20, 60], size: [120, 40, 120] }, pin])?.[0]?.apertureMm).toEqual([296, 126]);
  // Nor does it matter how the panels are laid out, or in what order.
  const panel6 = (x: number, z: number, w: number, h: number) => ({ kind: "box", center: [x, 20, z], size: [w, 40, h] }) satisfies PartTypeDefinition["geometry"][number];
  const six = [panel6(-120, 175, 120, 70), panel6(0, 175, 120, 70), panel6(120, 140, 120, 140), panel6(-120, 70, 120, 140), panel6(0, 105, 120, 70), panel6(60, 35, 240, 70)];
  for (const panels of [six, [...six].reverse()]) expect(lamps("Exit sign", [...panels, head1])?.[0]).toMatchObject({ positionMm: [980, 2000, 2805], apertureMm: [336, 186] });
  // A round housing counts, or it would hide the face. Heads in front of one still don't.
  const housing = { kind: "cylinder", center: [0, 0, 0], radius: 90, height: 180, axis: "x" } satisfies PartTypeDefinition["geometry"][number];
  const depth = (...geometry: PartTypeDefinition["geometry"]) => lamps("Exit sign", geometry)?.[0]?.signDepthMm;
  const front = { kind: "cylinder", center: [0, 130, 0], radius: 30, height: 80, axis: "y" } satisfies PartTypeDefinition["geometry"][number];
  expect(depth(housing, front)).toBe(180);
  expect(depth({ kind: "box", center: [0, 0, 0], size: [200, 40, 180] }, housing, front)).toBe(180);
  // It is the lit legend that has to show: 49% of this housing is hidden, but 68% of its legend.
  expect(depth({ kind: "box", center: [0, 20, 60], size: [200, 40, 120] }, { kind: "cylinder", center: [0, 89, 60], radius: 49, height: 120, axis: "x" })).toBe(138);
  // The face is drawn 3 mm in front of the sign. So a panel 2 mm proud of it hides nothing, and one 9 mm proud is cleared from the 7 mm button, not past the 11 mm one.
  const button = (x: number, z: number, radius: number, proud: number) => ({ kind: "cylinder", center: [x, 40 + proud / 2, z], radius, height: proud, axis: "y" }) satisfies PartTypeDefinition["geometry"][number];
  const panel = { kind: "box", center: [0, 20, 60], size: [200, 40, 120] } satisfies PartTypeDefinition["geometry"][number];
  expect(depth(panel, button(0, 60, 60, 2))).toBe(40);
  expect(depth(panel, button(-80, 60, 8, 5), button(80, 60, 8, 7), button(0, 60, 60, 9), button(71, 27, 10, 11))).toBe(47);
  // A thin sign is drawn 40 mm deep, so this cylinder is already behind its face.
  expect(depth({ kind: "box", center: [0, 5, 0], size: [300, 10, 150] }, { kind: "cylinder", center: [0, 15, 0], radius: 75, height: 10, axis: "y" })).toBe(40);
  // The housing reaches only 5 mm under the heads, so a light between them would hang in the air. It stays under one of them.
  const head = (x: number) => ({ kind: "cylinder", center: [x, 80, 50], radius: 50, height: 100, axis: "y" }) satisfies PartTypeDefinition["geometry"][number];
  expect(lamps("Exit combo", [{ kind: "box", center: [0, 22.5, 50], size: [500, 45, 100] }, head(-225), head(225)])?.[1]?.positionMm.slice(0, 2)).toEqual([920, 1775]);
});
