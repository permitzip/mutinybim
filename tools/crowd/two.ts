// SPDX-License-Identifier: Apache-2.0
// Two people on G-451 against a running local dev server, over real sockets and in real time.
//   BIM_DEV_EDITOR=off BIM_DEV_PORT=3195 npm run demo      (in one terminal)
//   node --import tsx tools/crowd/two.ts 3195              (in another)
import { WebSocket } from "ws";
import { setPartMeshProvider, type Command } from "@permitzip/bim-kernel";
import { MeshCache } from "@permitzip/bim-geometry";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { nodeManifoldEngine } from "../../packages/bim-geometry/testing/node-manifold";
import { FRAME, Page, type Key } from "../../packages/bim-viewer-3d/__tests__/support/walk-pages";

const TRUCK = "showcase-moves-forklift", RAIL = "showcase-moves-rail";
const url = `ws://127.0.0.1:${process.argv[2] ?? "3095"}/sync`;
const sleep = (seconds: number) => new Promise((r) => setTimeout(r, seconds * 1000));
let failed = 0;
const say = (what: string, ok: boolean, got: unknown = "") => { if (!ok) failed += 1; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` (got ${JSON.stringify(got)})`}`); };

async function dial(page: Page): Promise<WebSocket> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => { socket.on("open", () => resolve()); socket.on("error", reject); });
  socket.on("message", (data) => page.client.receive(data.toString()));
  page.connect((data) => { if (socket.readyState === WebSocket.OPEN) socket.send(data); });
  return socket;
}
async function join(name: string, eye: readonly [number, number, number], look: readonly [number, number, number]) {
  const page = new Page({ actor: { id: name.toLowerCase(), name, kind: "human" }, modelId: "showcase-demo", draws: (id) => id === TRUCK || id === RAIL, eye, look });
  let socket = await dial(page);
  while (!page.model) await sleep(0.05);
  page.start();
  let asleep = false;
  let last = performance.now();
  const timer = setInterval(() => { const now = performance.now(); if (!asleep) page.frame(now, Math.min(0.1, (now - last) / 1000)); last = now; }, FRAME * 1000);
  return {
    page, hold: async (seconds: number, ...keys: Key[]) => { page.hold(...keys); await sleep(seconds); page.hold(); },
    drop: () => { page.disconnect(); socket.terminate(); }, back: async () => { socket = await dial(page); },
    close: () => { clearInterval(timer); page.stop(); socket.close(); }, sleep: (on: boolean) => { asleep = on; },
  };
}
const x = (p: { page: Page }) => Math.round(p.page.drawn(TRUCK)?.xMm ?? 0);

async function main() {
  installFirstPartyAddOns();
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  Object.defineProperty(globalThis, "Element", { value: class {}, configurable: true });
  const priya = await join("Priya", [59.7, 1.65, -561.8], [59.7, 0.9, -560]);
  const avery = await join("Avery", [59.7, 1.65, -558.2], [59.7, 0.9, -560]);
  await sleep(1.3);
  say("they see each other", priya.page.others === 1 && avery.page.others === 1, [priya.page.others, avery.page.others]);
  say("both are offered the forklift", /^Drive/.test(priya.page.says() ?? "") && /^Drive/.test(avery.page.says() ?? ""), [priya.page.says(), avery.page.says()]);

  priya.page.use(); avery.page.use();
  await sleep(1);
  say("both press E at once: one drives", Number(priya.page.driving()) + Number(avery.page.driving()) === 1, [priya.page.driving(), avery.page.driving()]);
  const [driver, other] = priya.page.driving() ? [priya, avery] : [avery, priya];
  await driver.hold(4, "W");
  await sleep(0.6);
  say("the driver stops at RAIL-A at 6,000 mm and is told", x(driver) === 6000 && /meets RAIL-A, 6,000 mm/.test(driver.page.says() ?? ""), [x(driver), driver.page.says()]);
  say("the other sees it there", Math.abs(x(other) - x(driver)) <= 1, [x(other), x(driver)]);
  other.page.edit({ type: "move_elements", ids: [RAIL], delta: { x: 1500, y: 0 } } as unknown as Command);
  await sleep(1);
  say("the other moves RAIL-A 1,500 mm on: the message clears", driver.page.driving() && !/meets/.test(driver.page.says() ?? ""), driver.page.says());
  await driver.hold(2.5, "W");
  say("and it drives on to 7,500 mm", x(driver) === 7500, x(driver));
  await driver.hold(1, "S");
  say("backing up clears that message too", !/meets/.test(driver.page.says() ?? "") && x(driver) < 7000, [x(driver), driver.page.says()]);
  await driver.hold(1.5, "Space");

  driver.drop();
  await driver.hold(1.2, "S");
  await driver.hold(1.2, "Space");
  await driver.back();
  await sleep(2.5);
  say("a driver whose line dropped is still aboard, and both see it in one place", driver.page.driving() && Math.abs(x(driver) - x(other)) <= 1, [driver.page.driving(), x(driver), x(other)]);

  driver.drop();
  await driver.hold(1, "W");
  await driver.hold(1.5, "Space");
  driver.page.use();
  await sleep(0.3);
  await driver.back();
  await sleep(7);
  say("they get off while the line is down: both see it in one place", !driver.page.driving() && Math.abs(x(driver) - x(other)) <= 1, [x(driver), x(other)]);

  const third = await join("Casey", [60 + x(driver) / 1000 - 0.3, 1.65, -558.2], [60 + x(driver) / 1000 - 0.3, 0.9, -560]);
  await sleep(1.5);
  say("a third person sees it where it was left", Math.abs(x(third) - x(driver)) <= 1, [x(third), x(driver)]);
  third.page.use();
  await sleep(0.6);
  say("and can get on", third.page.driving(), third.page.says());
  third.page.hold("S");
  await sleep(0.8);
  third.close();
  await sleep(1);
  say("they leave mid-drive: the others keep it where it last was, and are one fewer", Math.abs(x(driver) - x(other)) <= 1 && driver.page.others === 1, [x(driver), x(other), driver.page.others]);
  other.page.edit({ type: "move_elements", ids: [RAIL], delta: { x: -1500, y: 0 } } as unknown as Command);
  await sleep(0.5);
  driver.close(); other.close();
  console.log(failed ? `${failed} failed` : "all as they should be");
  process.exit(failed ? 1 : 0);
}
void main();
