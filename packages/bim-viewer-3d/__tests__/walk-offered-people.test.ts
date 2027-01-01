/** @mutinybim-bare-kernel People a host offers to whoever walks: who somebody is who chose nobody, and changing into them once. */
import * as THREE from "three";
import { exampleFoldingLeaves, lookFor, meshFileBodies, setPartMeshProvider, withModelInForce, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { MeshCache } from "@permitzip/bim-geometry";
import { OfferedFigures } from "@permitzip/bim-script/offered-figures";
import { listOf, offered as offeredFigure, smallFigure } from "../../bim-script/__tests__/support/small-figure";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { setDeviceTierOverrideForTests } from "../src/device-profile";
import { DEFAULT_GAME_WALK_CONFIG, GameWalkController } from "../src/game-walk";
import { partTypeMeshes, partTypeSkins, partTypeSkinSteps } from "../src/native-geometry";
import { PLAIN_PERSON, WalkAvatars, Wardrobe, type OfferedLooks, type WardrobeHost } from "../src/walk-avatars";
import { LOW_POLY_LOOKS, lowPolyFor } from "../src/walk-low-poly";
import { WalkBehind } from "../src/walk-behind";
import { PersonFigure } from "../src/walk-person";
import { WalkTogether } from "../src/walk-together";

beforeAll(async () => setPartMeshProvider(new MeshCache(await nodeManifoldEngine())));
afterAll(() => setPartMeshProvider(null));
afterEach(() => setDeviceTierOverrideForTests(null));

const avatarType = (typeName: string): PartTypeDefinition => ({ ...exampleFoldingLeaves(), typeName, behaviors: [{ kind: "avatar", eyeHeightMm: 1200, motions: [] }] });
const crew = { "people.ann": avatarType("Ann"), "people.ben": avatarType("Ben") };
const suit = avatarType("Suit");

/** A host with a crew, whose figures come when `come` says so. */
function people() {
  const asked = new Set<string>(), here = new Set<string>();
  let everyday: readonly string[] | null = null, broken = false;
  const offered: OfferedLooks = {
    begin: () => undefined,
    everyday: () => everyday,
    choices: () => (everyday ? Object.keys(crew).map((id) => ({ id, name: id })) : []),
    has: (id) => (everyday ? id in crew : null),
    figure: (id) => { asked.add(id); return here.has(id) ? Object.entries(crew).find(([name]) => name === id)?.[1] ?? null : null; },
    hands: (id) => (id === "people.ann" ? { hand: "#c48d76", sleeve: "#0c3c73", finish: "skin" } : id === "people.ben" ? { hand: "#905e46", finish: "skin" } : null),
    lowPoly: (id) => (id === "people.ann" ? "low-poly.woman" : id === "people.ben" ? "low-poly.foreman" : undefined),
    awaits: (id) => id in crew && !here.has(id),
    filesOf: () => null,
    onChange: () => () => undefined,
  };
  const material = new THREE.MeshStandardMaterial();
  const host: WardrobeHost = {
    definition: (id) => (id === "suit" ? suit : null), types: () => [["suit", suit]], meshes: (definition) => { if (broken) throw new Error("no such shape"); return partTypeMeshes(definition, "crew"); }, skins: () => [], material: () => material, offered: () => offered,
  };
  const avatars = new WalkAvatars(host);
  avatars.who("avery");
  return { avatars, offered, asked, come: (id: string) => here.add(id), fail: () => { broken = true; }, list: (ids: readonly string[] = Object.keys(crew)) => { everyday = ids; } };
}

function walkBehind({ avatars }: ReturnType<typeof people>) {
  const floor = new THREE.Mesh(new THREE.BoxGeometry(20, 0.2, 20), new THREE.MeshBasicMaterial());
  floor.position.y = -0.1;
  const camera = new THREE.PerspectiveCamera(60, 1.6);
  camera.position.y = 1.65;
  const walk = new GameWalkController();
  walk.start(camera, null, () => [floor]);
  const behind = new WalkBehind(avatars);
  behind.name({ id: "avery", name: "Avery" });
  behind.start(true);
  const body = () => avatars.group.getObjectByName("Yourself")?.children ?? [];
  const run = (frames: number) => {
    const seen = new Set<THREE.Object3D | undefined>();
    for (let i = 0; i < frames; i++) {
      walk.step(1 / 60);
      behind.step(1 / 60, walk, camera, null);
      avatars.step(1 / 60, camera);
      expect(body().length).toBeLessThan(2);
      seen.add(body()[0]);
    }
    return seen;
  };
  return { body, run, see: (on: boolean) => { behind.set(on); }, end: () => { behind.dispose(); walk.stop(); } };
}

const geometryOf = (figure: THREE.Object3D | undefined): unknown => {
  const vest = figure?.getObjectByName("Vest");
  return vest instanceof THREE.Mesh ? vest.geometry : undefined;
};

it("makes whoever chose nobody one of the crew, always the same one, and says so to others", () => {
  const at = people();
  expect(at.avatars.worn()).toBeUndefined();
  at.list();
  const mine = lookFor("avery", Object.keys(crew));
  expect(at.avatars.worn()).toBe(mine);
  expect(at.avatars.choices().map((c) => c.id)).toEqual(expect.arrayContaining([...Object.keys(LOW_POLY_LOOKS), "people.ann", "people.ben", "suit"]));
});

it("keeps a choice made before, of the one plain figure there was too, and the view's crew goes before the host's", () => {
  const { avatars, list } = people();
  list();
  avatars.wear("suit");
  expect(avatars.worn()).toBe("suit");
  avatars.wear("low-poly.woman");
  expect(avatars.worn()).toBe("low-poly.woman");
  avatars.wear(PLAIN_PERSON);
  expect(avatars.worn()).toBe(lowPolyFor("avery"));
  avatars.wear("a part of another model");
  expect(Object.keys(crew)).toContain(avatars.worn());
  avatars.viewWears(["nobody here", "suit"]);
  expect(avatars.worn()).toBe("suit");
  avatars.viewWears(["low-poly.foreman"]);
  expect(avatars.worn()).toBe("low-poly.foreman");
  avatars.viewWears([]);
  expect(avatars.worn()).toBe(lowPolyFor("avery"));
});

it("waits for a view's whole crew to be known, so nobody is one and then another", () => {
  const { avatars, list } = people();
  avatars.viewWears(["suit", "people.ann"]);
  expect(avatars.worn()).toBeUndefined();
  list();
  expect(["suit", "people.ann"]).toContain(avatars.worn());
});

it("shows nobody until the figure is ready, and never somebody else first", () => {
  const at = people(), walk = walkBehind(at);
  expect([...walk.run(20)]).toEqual([undefined]);
  at.list();
  expect([...walk.run(20)]).toEqual([undefined]);
  at.come(at.avatars.worn() ?? "");
  const seen = [...walk.run(120)];
  expect(seen).toHaveLength(2);
  expect(seen[1]).toBeDefined();
  expect(seen[1]?.getObjectByName("Vest")).toBeUndefined();
  expect([...walk.run(120)]).toEqual([seen[1]]);
  walk.end();
});

it("has the figure's own low-poly worker stand in once it is long in coming, then changes once", () => {
  const at = people(), walk = walkBehind(at);
  at.list(["people.ann"]);
  const [nobody, standIn, ...others] = walk.run(300);
  expect(nobody).toBeUndefined();
  expect(standIn?.getObjectByName("Vest")).toBeDefined();
  expect(others).toHaveLength(0);
  const woman = new PersonFigure({ name: "", color: new THREE.Color(), look: "low-poly.woman" });
  expect(geometryOf(standIn)).toBe(geometryOf(woman.root));
  woman.dispose();
  at.come("people.ann");
  const seen = [...walk.run(120)];
  expect(seen).toHaveLength(2);
  expect(seen[1]?.getObjectByName("Vest")).toBeUndefined();
  walk.end();
});

it("has a low-poly worker stand in at once for somebody who can't be had, and for everyone where a host offers nobody", () => {
  const at = people(), walk = walkBehind(at);
  at.list([]);
  const seen = [...walk.run(20)];
  expect(seen).toHaveLength(1);
  expect(seen[0]?.getObjectByName("Vest")).toBeDefined();
  walk.end();
  const alone = new WalkTogether(new THREE.Scene(), jest.fn(), jest.fn(), undefined, undefined, new Wardrobe({ definition: () => null, types: () => [], meshes: () => [], skins: () => [], material: () => new THREE.MeshStandardMaterial() }));
  alone.receive("b", { id: "blake", name: "Blake", pose: { x: 0, y: 0, z: -4, yaw: 0, pitch: 0, eyeHeight: 1.65 } }, 0);
  expect(alone.group.getObjectByName("Vest")).toBeDefined();
  alone.dispose();
});

it("leaves it to the others who somebody is when the host couldn't be asked here, and tells them any choice", () => {
  const { avatars, list } = people();
  list([]);
  expect([avatars.worn(), avatars.said()]).toEqual([lowPolyFor("avery"), undefined]);
  avatars.viewWears(["low-poly.woman"]);
  expect(avatars.said()).toBe("low-poly.woman");
  avatars.viewWears([]);
  expect(avatars.said()).toBe(lowPolyFor("avery"));
  avatars.viewWears(undefined);
  avatars.wear(PLAIN_PERSON);
  expect(avatars.said()).toBe(lowPolyFor("avery"));
});

it("is whom they chose while the host is still asked about them, and nobody the view names meanwhile", () => {
  const at = people(), walk = walkBehind(at);
  at.avatars.wear("people.ann");
  at.avatars.viewWears(["low-poly.man"]);
  expect([at.avatars.worn(), at.avatars.said()]).toEqual(["people.ann", "people.ann"]);
  expect([...walk.run(20)]).toEqual([undefined]);
  at.list(["people.ben"]);
  expect(at.avatars.worn()).toBe("people.ann");
  walk.end();
});

it("shows one low-poly worker and its own gloves if a host offers the same id", () => {
  setDeviceTierOverrideForTests("standard");
  const { offered, avatars, list, asked } = people();
  const id = "low-poly.man";
  list([id]);
  offered.choices = () => [{ id, name: "Another figure" }];
  offered.hands = () => ({ hand: "#ff0000", finish: "skin" });
  avatars.wear(id);
  expect(avatars.choices().filter((choice) => choice.id === id)).toEqual([{ id, name: LOW_POLY_LOOKS[id]?.name }]);
  expect(avatars.hands()).toBeNull();
  expect(avatars.wardrobe.wearable(id)).toBeNull();
  expect(asked.size).toBe(0);
});

it("shows a low-poly worker at once, whatever the host is still asked", () => {
  const at = people(), walk = walkBehind(at);
  at.offered.awaits = () => true;
  at.avatars.wear("low-poly.man");
  const [first, ...others] = walk.run(20);
  expect([geometryOf(first) !== undefined, others.length]).toEqual([true, 0]);
  walk.end();
});

it("has the right worker stand in from the start where lifelike people aren't drawn", () => {
  setDeviceTierOverrideForTests("constrained");
  const at = people(), walk = walkBehind(at);
  at.avatars.wear("people.ann");
  expect([...walk.run(20)]).toEqual([undefined]);
  at.list();
  const [standIn, ...others] = walk.run(60);
  const woman = new PersonFigure({ name: "", color: new THREE.Color(), look: "low-poly.woman" });
  expect([geometryOf(standIn) === geometryOf(woman.root), others.length]).toEqual([true, 0]);
  woman.dispose();
  walk.end();
});

it.each(["standard", "constrained"] as const)("draws whoever chose someone nobody has as the person they are otherwise, and no one first, on a %s machine", (tier) => {
  setDeviceTierOverrideForTests(tier);
  // Known to be missing only once the host was asked about them on their own.
  let gone = false;
  const at = people(), { has, awaits } = at.offered;
  at.offered.has = (id) => (id === "a dragon of another model" ? (gone ? false : null) : has(id));
  at.offered.awaits = (id) => (id === "a dragon of another model" ? !gone : awaits(id));
  const walk = walkBehind(at);
  at.avatars.wear("a dragon of another model");
  at.list(["people.ann"]);
  expect([...walk.run(20)]).toEqual([undefined]);
  gone = true;
  expect(at.avatars.wardrobe.lookOf("avery", "a dragon of another model")).toBe("people.ann");
  at.come("people.ann");
  const seen = [...walk.run(120)].filter((figure) => figure !== undefined);
  const woman = new PersonFigure({ name: "", color: new THREE.Color(), look: "low-poly.woman" });
  expect([seen.length, geometryOf(seen[0]) === (tier === "standard" ? undefined : geometryOf(woman.root))]).toEqual([1, true]);
  woman.dispose();
  walk.end();
});

it("waits for nobody who can't be made, each time they are looked at", () => {
  const at = people(), walk = walkBehind(at), said = jest.spyOn(console, "error").mockImplementation(() => undefined);
  at.list();
  at.fail();
  at.avatars.wear("suit");
  walk.run(20);
  walk.see(false);
  walk.see(true);
  const [first, ...others] = walk.run(20);
  expect([geometryOf(first) !== undefined, others.length, said.mock.calls.length]).toEqual([true, 0, 1]);
  said.mockRestore();
  walk.end();
});

it("tries on the person they are, not one their label would be", () => {
  const at = people(), walker = { pose: () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, eyeHeight: 1.65 }) } as unknown as GameWalkController;
  at.list([]);
  at.avatars.who("blake");
  const look = lowPolyFor("blake"), label = ["You", "Me", "Us", "Them"].find((name) => lowPolyFor(name) !== look) ?? "";
  at.avatars.tryOn(walker, label);
  const same = new PersonFigure({ name: "", color: new THREE.Color(), look });
  expect(geometryOf(at.avatars.group)).toBe(geometryOf(same.root));
  same.dispose();
  at.avatars.stop();
});

it("is themselves at once when they look again, and leaves nothing made after the walk", () => {
  const at = people(), walk = walkBehind(at);
  at.list();
  at.come(at.avatars.worn() ?? "");
  walk.run(120);
  const freed = jest.fn();
  walk.body()[0]?.traverse((o) => { if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).addEventListener("dispose", freed); });
  walk.see(false);
  expect(walk.body()).toHaveLength(0);
  walk.see(true);
  const [first, ...others] = walk.run(60);
  expect(others).toHaveLength(0);
  expect(first).toBeDefined();
  expect(first?.getObjectByName("Vest")).toBeUndefined();
  expect(freed).not.toHaveBeenCalled();
  walk.end();
  expect(freed).toHaveBeenCalled();
});

it("shows a chosen avatar from behind in a walk alone", () => {
  const at = people(), walk = walkBehind(at);
  at.avatars.wear("suit");
  walk.run(60);
  expect(walk.body()).toHaveLength(1);
  expect(walk.body()[0]?.getObjectByName("Vest")).toBeUndefined();
  walk.end();
});

it("leaves the eyes of whoever chose nobody where they are", () => {
  const { avatars, list, come, asked } = people();
  list();
  for (const id of Object.keys(crew)) come(id);
  const walker = { setEyeHeight: jest.fn() } as unknown as GameWalkController;
  avatars.fitEyes(walker);
  expect(walker.setEyeHeight).toHaveBeenLastCalledWith(DEFAULT_GAME_WALK_CONFIG.eyeHeightM, expect.any(Number));
  // Their figure isn't fetched to find out: nothing would change.
  expect(asked.size).toBe(0);
  avatars.wear("people.ann");
  avatars.fitEyes(walker);
  expect(walker.setEyeHeight).toHaveBeenLastCalledWith(1.2, expect.any(Number));
});

it("keeps plain gloves when an older host offers figures without hand colours", () => {
  const { avatars, offered, list, asked } = people();
  delete offered.hands;
  list(["people.ann"]);
  expect(avatars.worn()).toBe("people.ann");
  expect(avatars.hands()).toBeNull();
  expect(asked.size).toBe(0);
});

it("gives whoever chose nobody the hands of the one of the crew others see, before that figure is read", () => {
  const { avatars, list, asked } = people();
  expect(avatars.hands()).toBeNull();
  list();
  avatars.viewWears(["people.ann"]);
  expect(avatars.hands()).toEqual({ hand: new THREE.Color("#c48d76"), sleeve: new THREE.Color("#0c3c73"), bare: true });
  avatars.viewWears(["people.ben"]);
  expect(avatars.hands()).toEqual({ hand: new THREE.Color("#905e46"), bare: true });
  expect(asked.size).toBe(0);
  // Whom they choose goes before whom they are given. This one names no hands.
  avatars.wear("suit");
  expect(avatars.hands()).toBeNull();
});

it("shows a computer that draws them plain the plain gloves, and never asks who a low-poly worker is", () => {
  const { avatars, list, asked } = people();
  list();
  setDeviceTierOverrideForTests("constrained");
  expect(avatars.worn()).toBeDefined();
  expect(avatars.hands()).toBeNull();
  setDeviceTierOverrideForTests(null);
  avatars.wear(PLAIN_PERSON);
  const walker = { setEyeHeight: jest.fn() } as unknown as GameWalkController;
  expect(avatars.hands()).toBeNull();
  avatars.fitEyes(walker);
  expect(walker.setEyeHeight).toHaveBeenLastCalledWith(DEFAULT_GAME_WALK_CONFIG.eyeHeightM, expect.any(Number));
  expect([...asked]).toEqual([]);
});

it("reads no figure on a machine without a real graphics card, and still tells others who to draw", () => {
  setDeviceTierOverrideForTests("constrained");
  const at = people(), walk = walkBehind(at);
  at.list();
  for (const id of Object.keys(crew)) at.come(id);
  expect(walk.run(60).size).toBe(1);
  expect(walk.body()[0]?.getObjectByName("Vest")).toBeDefined();
  expect(at.asked.size).toBe(0);
  const worn = at.avatars.worn();
  expect(Object.keys(crew)).toContain(worn);
  // They are told they see a low-poly worker. One of the model's own is drawn here too.
  expect([worn, "suit"].map((id) => at.avatars.wardrobe.plainHere(id ?? ""))).toEqual([true, false]);
  walk.end();
});

it("draws someone else as the one of the crew they say, once that figure is here", () => {
  const at = people();
  at.list();
  const share = new WalkTogether(new THREE.Scene(), jest.fn(), jest.fn(), undefined, undefined, at.avatars.wardrobe);
  const person = { id: "blake", name: "Blake", pose: { x: 0, y: 0, z: -4, yaw: 0, pitch: 0, eyeHeight: 1.65, avatar: "people.ben" } };
  const controller = new GameWalkController(), camera = new THREE.PerspectiveCamera();
  share.receive("b", person, 0);
  const frames = (n: number) => { for (let i = 1; i <= n; i++) { at.avatars.wardrobe.step(() => true); share.receive("b", person, i * 16); share.step(controller, camera, 0.016, i * 16); } };
  const drawn = () => { const as: string[] = []; share.group.traverse((o) => { if (o instanceof THREE.Mesh) as.push(o.name); }); return as; };
  frames(30);
  // Their name says somebody is there. Who they are isn't here yet.
  expect(drawn()).toEqual([]);
  at.come("people.ben");
  frames(30);
  expect(drawn().length).toBeGreaterThan(0);
  expect(drawn()).not.toContain("Vest");
});

it("draws whoever went quiet for a while as themselves from the first frame they are back", () => {
  const at = people();
  at.list();
  at.come("people.ben");
  const share = new WalkTogether(new THREE.Scene(), jest.fn(), jest.fn(), undefined, undefined, at.avatars.wardrobe);
  const person = { id: "blake", name: "Blake", pose: { x: 0, y: 0, z: -4, yaw: 0, pitch: 0, eyeHeight: 1.65, avatar: "people.ben" } };
  const controller = new GameWalkController(), camera = new THREE.PerspectiveCamera();
  const until = (seconds: number) => { at.avatars.wardrobe.step(() => true); share.step(controller, camera, 0.016, seconds * 1000); };
  share.receive("b", person, 0);
  for (let i = 1; i < 60; i++) until(i / 60);
  const freed = jest.fn();
  share.group.children[0]?.traverse((o) => { if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).addEventListener("dispose", freed); });
  until(60);
  expect(share.group.children).toHaveLength(0);
  // Back on another connection.
  share.receive("c", person, 61_000);
  expect(share.group.children).toHaveLength(1);
  expect(share.group.getObjectByName("Vest")).toBeUndefined();
  expect(freed).not.toHaveBeenCalled();
  // Whoever stays away is not kept for ever.
  until(120);
  until(600);
  expect(freed).toHaveBeenCalled();
  share.dispose();
});

test("somebody the host offers is shaped by their own file, whichever building is open", async () => {
  const reed = smallFigure(1700);
  const definition = await new OfferedFigures([listOf(offeredFigure("firm.reed", reed))], { get: async () => reed.bytes }).lookFor("firm.reed", true);
  if (!definition) throw new Error("nobody by that name");
  const close = meshFileBodies.open("figures", { apart: true });
  expect(meshFileBodies.add("figures", reed.info.digest, reed.bytes)).toBeNull();
  withModelInForce("a-building", () => {
    expect([...partTypeSkinSteps(definition, "figures")].length).toBeGreaterThan(0);
    expect(partTypeSkins(definition, "figures")).toHaveLength(1);
    // The building has no such file.
    expect(partTypeSkins(definition, "a-building")).toEqual([]);
  });
  close();
});
