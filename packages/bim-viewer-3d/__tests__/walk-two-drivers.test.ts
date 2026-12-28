/**
 * @jest-environment node
 *
 * Two people and one forklift: sheet G-451's own truck and rail, a real hub,
 * and two pages with a line that takes 50 ms each way.
 */
import { DEFAULT_SETTINGS, executeCommand, setPartMeshProvider, withUpgradePolicy, type Actor, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { MeshCache } from "@permitzip/bim-geometry";
import { InMemoryCommitStore, Sequencer, SyncHub } from "@permitzip/bim-sync";
import { showcaseDrivablePartsSheet } from "../../bim-first-party/src/seed/showcase-drivable-parts";
import { showcaseMovesSheet } from "../../bim-first-party/src/seed/showcase-moves";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { FRAME, Page, type Key } from "./support/walk-pages";

beforeAll(async () => {
  installFirstPartyAddOns();
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  Object.defineProperty(globalThis, "Element", { value: class {}, configurable: true });
});
afterAll(() => {
  setPartMeshProvider(null);
  Reflect.deleteProperty(globalThis, "Element");
});

const PRIYA: Actor = { id: "priya", name: "Priya", kind: "human" };
const AVERY: Actor = { id: "avery", name: "Avery", kind: "human" };
const CASEY: Actor = { id: "casey", name: "Casey", kind: "human" };

const typeIn = (commands: readonly Command[], mark: string): PartTypeDefinition => {
  for (const c of commands) if (c.type === "place_part" && c.mark === mark && c.partType) return c.partType;
  throw new Error(`${mark} should bring its type`);
};

/** FORKLIFT-A at the origin facing +y with RAIL-A 6,930 mm ahead, and FORKLIFT-B 30 m to the side, facing a third one 9 m off. */
function site(values: Readonly<Record<string, number>>): ModelState {
  let model: ModelState = { modelId: "two-drivers", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const truck = typeIn(showcaseDrivablePartsSheet(), "TRUCK-1");
  const place = (partId: string, typeId: string, x: number, y: number, mark: string, rotationDeg = 0, partType?: PartTypeDefinition) =>
    ({ type: "place_part", partId, typeId, levelId: "L1", position: { x, y }, mark, rotationDeg, ...(partType ? { partType } : {}) }) as const;
  for (const command of [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 } as const,
    { ...place("truck", "truck-type", 0, 0, "FORKLIFT-A", 0, truck), values },
    place("rail", "rail-type", 0, 6930, "RAIL-A", 0, typeIn(showcaseMovesSheet(), "RAIL-A")),
    place("east", "truck-type", 30_000, 0, "FORKLIFT-B"),
    place("west", "truck-type", 30_000, 9000, "FORKLIFT-C", 180),
  ]) {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  }
  return model;
}

interface Line { up: boolean; readonly conn: { readonly id: string; send(data: string): void } }

/** One hub, its people, and a clock they share. */
class Yard {
  now = Date.UTC(2026, 11, 24);
  readonly pages: Page[] = [];
  private readonly lines = new Map<Page, Line>();
  private readonly mail: { at: number; go: () => void | Promise<void> }[] = [];
  private lineNo = 0;

  private constructor(readonly hub: SyncHub, readonly store: InMemoryCommitStore, private readonly lagMs: number) {
    jest.spyOn(Date, "now").mockImplementation(() => this.now);
  }

  static async open(lagMs = 50, values: Readonly<Record<string, number>> = {}): Promise<Yard> {
    const store = new InMemoryCommitStore(site(values));
    const yard = new Yard(new SyncHub(await Sequencer.start(store)), store, lagMs);
    running.push(() => { for (const page of yard.pages) page.stop(); });
    return yard;
  }

  private post(go: () => void | Promise<void>): void {
    this.mail.push({ at: this.now + this.lagMs, go });
  }

  /** Someone opens the page, and is on their feet beside a truck once the model has come. */
  async join(actor: Actor, eye: readonly [number, number, number], look: readonly [number, number, number]): Promise<Page> {
    const page = new Page({ actor, modelId: "two-drivers", eye, look });
    this.pages.push(page);
    this.connect(page);
    await this.pass(0.3);
    page.start();
    await this.pass(0.3);
    return page;
  }

  connect(page: Page): void {
    const line: Line = { up: true, conn: { id: `line-${++this.lineNo}`, send: (data) => this.post(() => { if (line.up) page.client.receive(data); }) } };
    this.lines.set(page, line);
    this.hub.join(line.conn);
    page.connect((data) => this.post(() => (line.up ? this.hub.handle(line.conn, data) : undefined)));
  }

  /** The page's line goes. `noticed`: the server hears of it at once; otherwise its end stays open, as after a lost signal. */
  cut(page: Page, noticed = true): void {
    const line = this.lines.get(page);
    if (!line) throw new Error("no line");
    line.up = false;
    page.disconnect();
    if (noticed) this.hub.leave(line.conn);
  }

  /** The tab is closed: its line goes and it draws no more frames. */
  close(page: Page): void {
    this.cut(page);
    this.pages.splice(this.pages.indexOf(page), 1);
    page.client.dispose();
    page.inWindow(() => { page.play.stop(); page.walk.stop(); });
  }

  /** The page is hidden and gets no frames. */
  asleep = new Set<Page>();

  async pass(seconds: number, keys: ReadonlyMap<Page, readonly Key[]> = new Map()): Promise<void> {
    for (const [page, held] of keys) page.hold(...held);
    for (let left = seconds; left > 1e-9; left -= FRAME) {
      this.now += FRAME * 1000;
      for (;;) {
        const i = this.mail.findIndex((m) => m.at <= this.now);
        if (i < 0) break;
        await this.mail.splice(i, 1)[0]?.go();
      }
      await new Promise((r) => setImmediate(r));
      for (const page of this.pages) if (page.together && !this.asleep.has(page)) page.frame(this.now);
    }
    for (const page of keys.keys()) page.hold();
  }
}

const running: (() => void)[] = [];
afterEach(() => { for (const stop of running.splice(0)) stop(); });

/** The forklift's parameter for how high its forks are. */
const FORKS = "lift";
const LEFT = [-1.8, 1.65, 0.3] as const;
const RIGHT = [1.8, 1.65, 0.3] as const;
const TRUCK = [0, 0.9, 0.3] as const;
const holding = (page: Page, ...keys: Key[]) => new Map([[page, keys]]);
const drivers = (yard: Yard) => yard.pages.filter((page) => page.driving()).length;

/** Every page draws this truck in the same place, to a millimetre. */
function agree(pages: readonly Page[], id = "truck"): void {
  const [first, ...rest] = pages.map((page) => page.drawn(id));
  for (const other of rest) {
    for (const axis of ["xMm", "yMm", "headingDeg"] as const) expect(Math.abs((other?.[axis] ?? 0) - (first?.[axis] ?? 0))).toBeLessThan(1);
  }
}

describe("two people and one forklift", () => {
  it("has one driver when both get on at the same moment, and the other is on their feet and can walk away", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, RIGHT, TRUCK);
    // Someone standing still says so once a second, so that is how long a newcomer may wait to see them.
    await yard.pass(1);
    expect([priya.others, avery.others]).toEqual([1, 1]);
    expect(avery.says()).toMatch(/^Drive/);
    priya.use();
    avery.use();
    expect(drivers(yard)).toBe(2);
    await yard.pass(0.5, new Map([[priya, ["W"]], [avery, ["S"]]]));
    expect([priya.driving(), avery.driving()]).toEqual([true, false]);
    expect(avery.walk.isRiding()).toBe(false);
    await yard.pass(1, holding(priya, "W"));
    await yard.pass(1.5, holding(priya, "Space"));
    agree(yard.pages);
    const before = avery.camera.position.clone();
    await yard.pass(1, holding(avery, "S"));
    expect(avery.camera.position.distanceTo(before)).toBeGreaterThan(0.5);
    priya.use();
    await yard.pass(1);
    expect(drivers(yard)).toBe(0);
    agree(yard.pages);
  });

  it.each([[0, "same frame"], [20, "20 ms apart"], [90, "90 ms apart"]])("ends with one driver, whoever was first, %i ms", async (gap) => {
    for (const [first, second] of [[0, 1], [1, 0]] as const) {
      const yard = await Yard.open();
      const pages = [await yard.join(PRIYA, LEFT, TRUCK), await yard.join(AVERY, RIGHT, TRUCK)];
      pages[first]?.use();
      if (gap > 0) await yard.pass(gap / 1000);
      pages[second]?.use();
      await yard.pass(1);
      expect(drivers(yard)).toBe(1);
    }
  });

  it("stops at RAIL-A at 6,000 mm, clears the message when the other person moves the rail away, and drives on", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, [4, 1.65, 0], [0, 1, 0]);
    priya.use();
    await yard.pass(5, holding(priya, "W"));
    expect(priya.drawn("truck")?.xMm).toBeCloseTo(6000, 1);
    expect(priya.says()).toContain("Carriage against RAIL-A, 6,000 mm");
    // Backing up clears it.
    await yard.pass(0.5, holding(priya, "S"));
    expect(priya.says()).not.toContain("against");
    await yard.pass(2, holding(priya, "W"));
    expect(priya.says()).toContain("Carriage against RAIL-A");
    avery.edit({ type: "move_elements", ids: ["rail"], delta: { x: 0, y: 2000 } } as unknown as Command);
    await yard.pass(0.5);
    expect(priya.driving()).toBe(true);
    expect(priya.says()).not.toContain("against");
    await yard.pass(4, holding(priya, "W"));
    expect(priya.drawn("truck")?.xMm).toBeCloseTo(8000, 1);
    expect(priya.says()).toContain("Carriage against RAIL-A, 8,000 mm");
    await yard.pass(1);
    agree(yard.pages);
  });

  it("can back out when the other person moves RAIL-A into the truck", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, [4, 1.65, 0], [0, 1, 0]);
    priya.use();
    await yard.pass(1.5, holding(priya, "W"));
    await yard.pass(1.5, holding(priya, "Space"));
    const at = priya.drawn("truck")?.xMm ?? NaN;
    // The rail now stands across the middle of the truck.
    avery.edit({ type: "move_elements", ids: ["rail"], delta: { x: 0, y: at - 6930 } } as unknown as Command);
    await yard.pass(0.5);
    expect(priya.driving()).toBe(true);
    await yard.pass(2.5, holding(priya, "S"));
    expect(priya.drawn("truck")?.xMm).toBeLessThan(at - 1500);
    await yard.pass(1.5, holding(priya, "Space"));
    agree(yard.pages);
  });

  it("is the other's to take at once when the driver closes the page mid-drive, from where it was last seen", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, [1.8, 1.65, -3], [0, 0.9, -3]);
    priya.use();
    await yard.pass(1.6, holding(priya, "W"));
    priya.hold("W");
    yard.close(priya);
    await yard.pass(1);
    const left = avery.drawn("truck")?.xMm ?? 0;
    expect(left).toBeGreaterThan(500);
    await yard.pass(0.5);
    expect(avery.drawn("truck")?.xMm).toBeCloseTo(left, 3);
    expect(avery.others).toBe(0);
    expect(avery.says()).toMatch(/^Drive/);
    avery.use();
    await yard.pass(1, holding(avery, "S"));
    expect(avery.driving()).toBe(true);
    expect(avery.drawn("truck")?.xMm).toBeLessThan(left - 200);
  });

  it("is the other's after 4.5 seconds, and not before, when the driver's page goes quiet, who then steps down", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, RIGHT, TRUCK);
    priya.use();
    await yard.pass(1);
    yard.asleep.add(priya);
    await yard.pass(3);
    avery.use();
    await yard.pass(0.5);
    expect(avery.driving()).toBe(false);
    await yard.pass(2);
    avery.use();
    await yard.pass(1);
    expect(avery.driving()).toBe(true);
    yard.asleep.delete(priya);
    await yard.pass(0.5);
    expect([priya.driving(), avery.driving()]).toEqual([false, true]);
    agree(yard.pages);
  });

  it.each([["at once", true], ["only later", false]] as const)("stays with a driver whose line drops for two seconds and comes back, when the server notices %s", async (_when, noticed) => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, [4, 1.65, 0], [0, 1, 0]);
    priya.use();
    await yard.pass(1);
    yard.cut(priya, noticed);
    await yard.pass(1, holding(priya, "W"));
    await yard.pass(1, holding(priya, "Space"));
    yard.connect(priya);
    await yard.pass(6);
    expect([priya.driving(), avery.driving()]).toEqual([true, false]);
    expect(avery.others).toBe(1);
    agree(yard.pages);
    await yard.pass(1, holding(priya, "S"));
    await yard.pass(1, holding(priya, "Space"));
    agree(yard.pages);
  });

  it("goes to whoever got on while the driver's line was down, and the driver steps down when it is back", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, RIGHT, TRUCK);
    priya.use();
    await yard.pass(1);
    yard.cut(priya);
    await yard.pass(0.5);
    avery.use();
    await yard.pass(1);
    expect(avery.driving()).toBe(true);
    yard.connect(priya);
    // Both sit still, and each says so only once a second.
    await yard.pass(2.5);
    expect([priya.driving(), avery.driving()]).toEqual([false, true]);
    expect(priya.walk.isRiding()).toBe(false);
    agree(yard.pages);
  });

  it("stands in one place for everyone after its driver got off while their line was down", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    await yard.join(AVERY, [4, 1.65, 0], [0, 1, 0]);
    priya.use();
    await yard.pass(1);
    yard.cut(priya);
    await yard.pass(1.5, holding(priya, "W"));
    await yard.pass(1.5, holding(priya, "Space"));
    priya.use();
    await yard.pass(0.5);
    expect(priya.driving()).toBe(false);
    yard.connect(priya);
    await yard.pass(10);
    agree(yard.pages);
  });

  it("stands in one place for everyone when a driver gets off just after their line came back", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    await yard.join(AVERY, [4, 1.65, 0], [0, 1, 0]);
    priya.use();
    await yard.pass(1);
    // The server still holds the old line, as it does after a lost signal.
    yard.cut(priya, false);
    await yard.pass(0.5);
    yard.connect(priya);
    await yard.pass(1, holding(priya, "W"));
    await yard.pass(1.5, holding(priya, "Space"));
    priya.use();
    await yard.pass(10);
    expect(priya.driving()).toBe(false);
    agree(yard.pages);
  });

  it("can be got on again after its driver starts a game, which puts it back", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, RIGHT, TRUCK);
    priya.use();
    await yard.pass(1);
    // What a saved game does when it begins or is left (`resetParts`).
    priya.inWindow(() => priya.play.restart(priya.walk));
    await yard.pass(10);
    expect(drivers(yard)).toBe(0);
    expect(avery.says()).toMatch(/^Drive/);
    avery.use();
    await yard.pass(0.5);
    expect(avery.driving()).toBe(true);
  });

  it("is where they left it for a third person who comes in mid-drive", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    await yard.join(AVERY, RIGHT, TRUCK);
    priya.use();
    await yard.pass(1.5, holding(priya, "W"));
    const casey = await yard.join(CASEY, [4, 1.65, 0], [0, 1, 0]);
    await yard.pass(1.5, holding(priya, "Space"));
    agree(yard.pages);
    priya.use();
    await yard.pass(1);
    agree(yard.pages);
    expect(casey.others).toBe(2);
  });
});

describe("two people and two forklifts", () => {
  const meet = async (lagMs: number) => {
    const yard = await Yard.open(lagMs);
    const priya = await yard.join(PRIYA, [28.2, 1.65, 0.3], [30, 0.9, 0.3]);
    const avery = await yard.join(AVERY, [31.8, 1.65, -9.3], [30, 0.9, -9.3]);
    priya.use();
    avery.use();
    await yard.pass(0.6);
    expect(drivers(yard)).toBe(2);
    return { yard, priya, avery };
  };

  it.each([[5], [50], [100]])("can both back away after they drive at each other, %i ms apart", async (lagMs) => {
    const { yard, priya, avery } = await meet(lagMs);
    await yard.pass(4, new Map([[priya, ["W"]], [avery, ["W"]]]));
    await yard.pass(1);
    const met = [priya.drawn("east")?.xMm ?? NaN, avery.drawn("west")?.xMm ?? NaN] as const;
    await yard.pass(2, new Map([[priya, ["S"]], [avery, ["S"]]]));
    expect(priya.drawn("east")?.xMm).toBeLessThan(met[0] - 1000);
    expect(avery.drawn("west")?.xMm).toBeLessThan(met[1] - 1000);
  });

  it("never drives through the other one: forward stays shut while they are into each other", async () => {
    const { yard, priya, avery } = await meet(100);
    await yard.pass(4, new Map([[priya, ["W"]], [avery, ["W"]]]));
    await yard.pass(1);
    const met = priya.drawn("east")?.xMm ?? NaN;
    await yard.pass(2, holding(priya, "W"));
    await yard.pass(2, holding(priya, "W", "A"));
    expect(priya.drawn("east")?.xMm).toBeLessThan(met + 50);
  });

  it("stops at a forklift that stands still with its driver aboard, and backs away", async () => {
    const { yard, priya, avery } = await meet(50);
    await yard.pass(4, holding(priya, "W"));
    await yard.pass(0.5);
    const met = priya.drawn("east")?.xMm ?? NaN;
    // Fork tips to fork tips is 9,000 less twice the reach of a forklift, and they don't overlap by more than a step.
    expect(met).toBeGreaterThan(3000);
    await yard.pass(1.5, holding(priya, "S"));
    expect(priya.drawn("east")?.xMm).toBeLessThan(met - 1000);
    expect(avery.driving()).toBe(true);
  });
});

describe("where the forks were left", () => {
  const forks = (page: Page) => Number(page.play.play.valuesOf("truck")[FORKS] ?? 0);

  it("stays as the one who had the seat left it, though someone else pressed E at the same moment", async () => {
    const yard = await Yard.open(50, { [FORKS]: 200 });
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, RIGHT, TRUCK);
    await yard.pass(1);
    priya.use();
    avery.use();
    await yard.pass(1);
    expect([priya.driving(), avery.driving()]).toEqual([true, false]);
    await yard.pass(1.5, holding(priya, "R"));
    const casey = await yard.join(CASEY, [6, 1.65, 3], TRUCK);
    await yard.pass(1.5);
    const up = forks(priya);
    expect(up).toBeGreaterThan(900);
    yard.close(priya);
    await yard.pass(6);
    expect(forks(avery)).toBeCloseTo(up, 0);
    expect(forks(casey)).toBeCloseTo(up, 0);
  });

  it("is the same for everyone after getting off with the line down, though the forklift never rolled", async () => {
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, LEFT, TRUCK);
    const avery = await yard.join(AVERY, RIGHT, TRUCK);
    await yard.pass(1);
    priya.use();
    avery.use();
    await yard.pass(1);
    await yard.pass(1, holding(priya, "R"));
    await yard.pass(0.5);
    yard.cut(priya);
    await yard.pass(1, holding(priya, "R"));
    priya.use();
    await yard.pass(0.5);
    expect(priya.driving()).toBe(false);
    expect(forks(priya)).toBeGreaterThan(forks(avery) + 100);
    yard.connect(priya);
    await yard.pass(6);
    expect(forks(avery)).toBeCloseTo(forks(priya), 0);
  });
});
