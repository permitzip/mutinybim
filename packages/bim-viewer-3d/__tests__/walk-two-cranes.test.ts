/**
 * @jest-environment node
 *
 * Two people and lane 5's crawler crane: a real hub and two pages with a line that takes 50 ms each way.
 */
import { partDefinition, DEFAULT_SETTINGS, executeCommand, setPartMeshProvider, withUpgradePolicy, type Actor, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { MeshCache } from "@permitzip/bim-geometry";
import { InMemoryCommitStore, Sequencer, SyncHub } from "@permitzip/bim-sync";
import { showcaseDrivablePartsSheet } from "../../bim-first-party/src/seed/showcase-drivable-parts";
import { showcaseCrawlerCraneSheet } from "../../bim-first-party/src/seed/showcase-crawler-crane";
import { craneLoadMm, craneRadiusMm } from "../../bim-first-party/src/seed/showcase-crawler-crane-part";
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

const typeIn = (commands: readonly Command[], mark: string): PartTypeDefinition => {
  for (const c of commands) if (c.type === "place_part" && c.mark === mark && c.partType) return c.partType;
  throw new Error(`${mark} should bring its type`);
};


type Box = readonly [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number];
const boxType = (name: string, [x0, y0, z0, x1, y1, z1]: Box): PartTypeDefinition => partDefinition("Test", {
  typeName: name, category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [], symbol: [{ kind: "rect", center: [(x0 + x1) / 2, (y0 + y1) / 2], size: [x1 - x0, y1 - y0] }], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "test" },
  geometry: [{ kind: "box", center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], size: [x1 - x0, y1 - y0, z1 - z0] }],
});
/** The hook where the beam hangs 1 m above the floor. */
const LOW = 6500 - (craneLoadMm(60, 6500) - 1000);
type Put = { mark: string; type: "truck" | "crane" | "wall"; x: number; y: number; deg?: number; values?: Record<string, number> };
let PUTS: readonly Put[] = [];
function site(): ModelState {
  let model: ModelState = { modelId: "two-drivers", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const types = { truck: typeIn(showcaseDrivablePartsSheet(), "TRUCK-1"), crane: typeIn(showcaseCrawlerCraneSheet(), "CRANE-1"), wall: boxType("Wall", [0, -20_000, 0, 200, 20_000, 6000]) };
  const seen = new Set<string>();
  const commands: Command[] = [{ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }];
  for (const { mark, type, x, y, deg = 0, values } of PUTS) {
    commands.push({ type: "place_part", partId: mark, typeId: `${type}-type`, levelId: "L1", position: { x, y }, mark, rotationDeg: deg, ...(values ? { values } : {}), ...(seen.has(type) ? {} : { partType: types[type] }) } as Command);
    seen.add(type);
  }
  for (const command of commands) {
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

  static async open(lagMs = 50): Promise<Yard> {
    const store = new InMemoryCommitStore(site());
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
jest.setTimeout(60_000);
afterEach(() => { for (const stop of running.splice(0)) stop(); });


/** What a page has a part's joint at. */
const at = (page: Page, id: string, name: string) => Number((page.play.play.valuesOf(id) as Record<string, number>)[name]);
const holding = (page: Page, ...keys: Key[]) => new Map([[page, keys]]);
/** Beside a crane or truck placed at x, y facing +y, looking at its seat. Scene z is minus y. */
const byCrane = (xMm = 0, yMm = 0, x = xMm / 1000, y = yMm / 1000) => [[x + 2.8, 1.65, -y - 0.9], [x + 1.2, 1.7, -y - 0.9]] as const;
const R = craneRadiusMm(60);
const crane: Put = { mark: "CRANE", type: "crane", x: 0, y: 0, values: { hook_up: LOW } };
jest.setTimeout(100_000);


const says = (page: Page) => page.says()?.replace(/ · R \/ F.*/, "") ?? null;

describe("two people and cranes", () => {
  it.each([5, 50, 100])("lets two loads that swung into each other swing apart again, on a line of %i ms", async (lag) => {
    PUTS = [crane, { ...crane, mark: "CRANE2", x: 8500 }];
    const yard = await Yard.open(lag);
    const priya = await yard.join(PRIYA, ...byCrane()), avery = await yard.join(AVERY, ...byCrane(8500));
    await yard.pass(1);
    priya.use();
    avery.use();
    await yard.pass(0.6);
    await yard.pass(3, new Map<Page, readonly Key[]>([[priya, ["J"]], [avery, ["U"]]]));
    const met = at(priya, "CRANE", "slew");
    // Two 6 m beams 8.5 m apart, both swinging in: a few degrees each and they meet.
    expect(met).toBeGreaterThan(-15);
    await yard.pass(1, holding(priya, "J"));
    expect(at(priya, "CRANE", "slew")).toBeGreaterThan(met - 0.5);
    await yard.pass(1, holding(priya, "U"));
    expect(at(priya, "CRANE", "slew")).toBeGreaterThan(met + 5);
  });

  it("agrees where the load was left by someone who got off with their line down", async () => {
    PUTS = [crane];
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, ...byCrane()), avery = await yard.join(AVERY, [-6, 1.65, 3], [0, 1, 0]);
    await yard.pass(1);
    priya.use();
    await yard.pass(0.6);
    await yard.pass(1, holding(priya, "J"));
    await yard.pass(0.5);
    yard.cut(priya);
    await yard.pass(1, holding(priya, "J"));
    priya.use();
    await yard.pass(0.3);
    expect(priya.driving()).toBe(false);
    yard.connect(priya);
    await yard.pass(8);
    expect(at(avery, "CRANE", "slew")).toBeCloseTo(at(priya, "CRANE", "slew"), 1);
  });

  it("goes on saying what stops one control while another moves freely", async () => {
    PUTS = [crane, { mark: "WALL", type: "wall", x: 8000, y: 0 }];
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, ...byCrane());
    await yard.pass(1);
    priya.use();
    await yard.pass(0.6);
    await yard.pass(4, holding(priya, "J"));
    expect(says(priya)).toBe("Get off · Beam on the hook meets WALL");
    priya.hold("J", "O");
    await yard.pass(0.3);
    expect(says(priya)).toBe("Get off · Beam on the hook meets WALL");
  });

  it("says something when a control stops at a forklift, as it does when it drives into one", async () => {
    PUTS = [crane, { mark: "TRUCK", type: "truck", x: 9500, y: R - 600 }];
    const yard = await Yard.open();
    const priya = await yard.join(PRIYA, ...byCrane());
    await yard.pass(1);
    priya.use();
    await yard.pass(0.6);
    await yard.pass(5, holding(priya, "J"));
    expect(at(priya, "CRANE", "slew")).toBeGreaterThan(-45);
    expect(says(priya)).toContain("TRUCK");
  });
});
