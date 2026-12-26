/** @jest-environment node */
/**
 * What lights a room for someone with a guest link, and what turns it off
 * (kernel `play/answers.ts`): the same lamps and breakers as for a member,
 * without the names, notes and light files they are read from.
 */
import { EffectRun, effectLinksOf, elementsOfKind, elementValues, LampIndex, PartPlay, PLAY_MODEL_ID, playCopy, resolveViewProps, updatePlayCopy, type BimElement, type ModelState, type PartInstance, type ViewAtmosphere } from "@permitzip/bim-kernel";
import { withModelPacks } from "@permitzip/bim-kernel/packs";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { BUILTIN_IES_PROFILES } from "@permitzip/bim-pack-electrical";
import { atmosphereStateFromView } from "@permitzip/bim-viewer-3d";

installFirstPartyAddOns();

const ROOM = "view-g447-powered-room-walk";
const PANEL = "showcase-power-panel";
const LIGHTS = ["showcase-power-light-1", "showcase-power-light-2", "showcase-power-light-3", "showcase-power-light-4"];

let model: ModelState;
let copy: ReturnType<typeof playCopy>;
beforeAll(() => {
  model = createShowcaseDemoModel();
  copy = playCopy(model, ROOM);
}, 180_000);

const lampsOf = (of: ModelState) => withModelPacks(of.modelId, () => new LampIndex().read(of.elements));
const withElements = (of: ModelState, ...changed: BimElement[]): ModelState => ({ ...of, elements: { ...of.elements, ...Object.fromEntries(changed.map((el) => [el.id, { ...el, version: el.version + 1 }])) } });
const part = (id: string): PartInstance => {
  const el = model.elements[id];
  if (el?.kind !== "part") throw new Error(`no part ${id}`);
  return el;
};
const answers = (of: ModelState) => elementValues(of.elements).filter((el) => (el.kind as string) === "walk_answer");

/** Somebody walking in a model: what they use, and which lamps are dark for them. */
function walker(of: ModelState) {
  const { uses, graph } = withModelPacks(of.modelId, () => effectLinksOf(of.elements));
  const run = new EffectRun(graph);
  const play = new PartPlay((id) => {
    const el = of.elements[id];
    const type = el?.kind === "part" ? of.elements[el.typeId] : undefined;
    return el?.kind === "part" && type?.kind === "part_type" ? { definition: type.definition, values: el.values, uses: uses.usesOf(id) } : null;
  }, () => uses.ids());
  play.connect(run);
  const lamps = lampsOf(of);
  return { play, run, uses, dark: () => lamps.flatMap(({ elementId }) => (elementId && run.isRunning(elementId) === false ? [elementId] : [])) };
}

test("a guest gets the same lamps as a member", () => {
  const theirs = lampsOf(copy.model);
  expect(copy.model.modelId).toBe(PLAY_MODEL_ID);
  expect(theirs.map((lamp) => lamp.id)).toEqual(expect.arrayContaining(LIGHTS));
  expect(theirs).toEqual(lampsOf(model));
  expect(copy.leftOut.lamps).toBe(0);
});

test("a troffer's face covers its lens, not a bar of the frame round it", () => {
  const light = part("showcase-power-light-1");
  const lamp = lampsOf(model).find(({ id }) => id === light.id);
  const type = model.elements[light.typeId];
  const lens = type?.kind === "part_type" ? type.definition.geometry.find((piece) => piece.material === "electrical.luminaire_diffuser") : undefined;
  if (!lamp || lens?.kind !== "box") throw new Error("no lamp with a flat lens");
  expect(lamp.positionMm).toEqual([light.position.x, light.position.y, 2743 - 4]);
  for (const side of [0, 1] as const) expect(Number(lens.size[side]) - lamp.apertureMm[side]).toBeCloseTo(2);
});

test("a thrown breaker darkens them on a guest's side, as on a member's", () => {
  const [member, guest] = [walker(model), walker(copy.model)];
  expect(guest.uses.usesOf(PANEL).map((use) => use.id)).toEqual(member.uses.usesOf(PANEL).map((use) => use.id));
  for (const { play } of [member, guest]) expect(play.use(PANEL, "ckt_1")).toBe(true);
  expect(guest.dark()).toEqual(LIGHTS);
  expect(guest.dark()).toEqual(member.dark());
  for (const { play } of [member, guest]) {
    play.use(PANEL, "ckt_1");
    play.use("showcase-power-switch", "toggle");
    play.use(PANEL, "ckt_3");
  }
  expect(guest.dark()).toEqual(LIGHTS);
  expect([guest.dark(), guest.run.without("showcase-power-door")]).toEqual([member.dark(), "No power"]);
});

test("an edit to a circuit reaches a guest who is already in", () => {
  const link = model.elements["showcase-power-circuit-1"];
  if (link?.kind !== "service_link") throw new Error("no circuit 1");
  const moved = { ...part("showcase-power-light-4"), served: {} };
  const next = withElements(model, { ...link, members: link.members.filter((m) => m.elementId !== moved.id) }, moved);
  const after = updatePlayCopy(playCopy(model, ROOM), next, [link.id, moved.id]);
  if (!after) throw new Error("a small edit made a whole new copy");
  const guest = walker(after.copy.model);
  guest.play.use(PANEL, "ckt_1");
  expect(guest.dark()).toEqual(LIGHTS.slice(0, 3));
  // Two circuits' worth of answers, never the building's.
  expect(after.change.put.length + after.change.removed.length).toBeLessThan(6);
});

describe("a view that is dark by its template", () => {
  const DARK: ViewAtmosphere = { lightingPreset: "night", darkness: 0.9, fog: { visibilityMm: 9000, color: "#223344" }, flicker: 0.4, flashlight: { on: true, reachMm: 9000 } };
  const from = () => {
    const view = model.elements[ROOM];
    if (view?.kind !== "view") throw new Error("no view");
    const { atmosphere: _, ...props } = view.props ?? {};
    const template = { id: "dark-template", kind: "view_template", version: 1, authoredRev: {}, name: "Dark", locks: ["visual_style"], props: { atmosphere: DARK } } as unknown as BimElement;
    return { template, of: withElements(model, template, { ...view, props: { ...props, viewTemplateId: "dark-template" } } as BimElement) };
  };
  const light = (of: ModelState) => {
    const view = of.elements[ROOM];
    return view?.kind === "view" ? atmosphereStateFromView(resolveViewProps(of.elements, view).props.atmosphere) : null;
  };

  test("is as dark for a guest, who never gets the template", () => {
    const { of } = from();
    const own = playCopy(of, ROOM).model;
    expect(light(own)).toMatchObject({ darkness: 0.9, flicker: 0.4, preset: "night", fog: DARK.fog, flashlight: DARK.flashlight });
    expect(light(own)).toEqual(light(of));
    expect(JSON.stringify(own)).not.toContain("dark-template");
  });

  test("goes along with an edit to the template: guests are given a fresh copy", () => {
    const { of, template } = from();
    const next = withElements(of, { ...template, props: { atmosphere: { ...DARK, darkness: 0.2 } } } as unknown as BimElement);
    expect(updatePlayCopy(playCopy(of, ROOM), next, ["dark-template"])).toBeNull();
    expect(light(playCopy(next, ROOM).model)).toMatchObject({ darkness: 0.2 });
  });
});

test("a lamp shaped by a file of the project's shines as a plain one, and the host is told", () => {
  const iesText = BUILTIN_IES_PROFILES.troffer_2x4_led.iesText;
  const [catalog] = elementsOfKind(model.elements, "service_catalog");
  const record = { ...catalog, id: "ies-lobby", entry: { type: "photometric_profile", name: "Lobby custom", iesText } } as unknown as BimElement;
  const of = withElements(model, record, { ...part(LIGHTS[0] ?? ""), values: { ...part(LIGHTS[0] ?? "").values, "electrical.photometric_profile": "Lobby custom" } });
  const own = playCopy(of, ROOM);
  const [full, plain] = [of, own.model].map((m) => lampsOf(m).find((lamp) => lamp.id === LIGHTS[0]));
  expect(full).toMatchObject({ shapeFromFile: true });
  expect(full?.photometricDistribution).toBeDefined();
  const { photometricDistribution: _, candelaCurve: __, shapeFromFile: ___, ...rest } = full ?? {};
  expect(plain).toEqual(rest);
  expect(own.leftOut.lamps).toBe(1);
  expect(JSON.stringify(own.model)).not.toMatch(/Lobby custom|TILT=|ies-lobby/);
  // It is told again when the file goes.
  const after = updatePlayCopy(own, withElements(of, part(LIGHTS[0] ?? "")), [LIGHTS[0] ?? ""]);
  expect(after?.copy.leftOut.lamps).toBe(0);
});

test("the answers hold no name, note, description or circuit id of the project's", () => {
  const MARK = "ZQMARK";
  // Only words nothing is decided by, so every answer is still there. `emergency` in a circuit's note is one that decides.
  const named = (el: BimElement): BimElement => {
    if (el.kind === "service_link") return { ...el, description: `${el.description ?? ""} ${MARK}` };
    if (el.kind === "part") return { ...el, mark: `${el.mark ?? ""} ${MARK}`, values: { ...el.values, ...("panel_name" in el.values ? { panel_name: MARK } : {}), note: MARK } };
    if (el.kind === "part_type") return { ...el, definition: { ...el.definition, familyName: `${el.definition.familyName} ${MARK}`, typeName: `${el.definition.typeName} ${MARK}` } };
    return "name" in el ? ({ ...el, name: MARK } as BimElement) : el;
  };
  let text = JSON.stringify(Object.fromEntries(elementValues(model.elements).map((el) => [el.id, named(el)])));
  // A script can call a circuit anything ("ckt-payroll-office"), and no guest gets the record itself.
  const links = elementsOfKind(model.elements, "service_link").map((el) => el.id);
  for (const id of links) text = text.replaceAll(JSON.stringify(id), JSON.stringify(`${id}-ZQLINK`));
  const of = { ...model, elements: JSON.parse(text) as ModelState["elements"] };
  const own = playCopy(of, ROOM).model;
  expect(links.length).toBeGreaterThan(10);
  expect(JSON.stringify(own)).not.toContain("ZQLINK");
  // Both still call a breaker the same thing, and it does the same.
  const [member, guest] = [walker(of), walker(own)];
  for (const id of new Set([...member.uses.ids(), ...guest.uses.ids()])) expect([id, guest.uses.usesOf(id).map((use) => use.id)]).toEqual([id, member.uses.usesOf(id).map((use) => use.id)]);
  for (const { play } of [member, guest]) play.use(PANEL, "ckt_1");
  expect(guest.dark()).toEqual(member.dark());
  expect(guest.dark().length).toBeGreaterThan(0);
  const theirs = answers(own);
  expect(theirs.length).toBe(answers(copy.model).length);
  expect(theirs.length).toBeGreaterThan(20);
  expect(theirs.filter((el) => JSON.stringify(el).includes(MARK)).map((el) => JSON.stringify(el).slice(0, 300))).toEqual([]);
});
