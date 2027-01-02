/** A test add-on whose coil names its own connector ends, and the demo model with one spliced in front of a terminal. No first-party add-on names an end of its own yet. */
import { ELEMENT_KIND_POINT, asConnectionId, asElementId, type BimElement, type ModelState, type UnknownRecord, type Vec2 } from "@permitzip/bim-kernel";
import { PACK_CONTRACT_VERSION, contribute, definePack } from "@permitzip/bim-kernel/packs";

export const COIL_ID = asElementId("coil-1");

export const COIL_ADD_ON = definePack({ id: "coildrill", name: "Coils (drill)", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
  contribute(ELEMENT_KIND_POINT, [
    {
      kind: "coildrill.coil",
      label: "Coil",
      nature: "physical",
      connectorEnds: {
        ends: [{ end: "coil_in", role: "upstream" }, { end: "coil_out", role: "downstream" }],
        point: (el) => Reflect.get(el, "position") as Vec2,
      },
    },
  ]),
]);

export function withCoil(model: ModelState, terminalId: string): ModelState {
  const terminal = model.elements[terminalId];
  const feed = model.connections.find((c) => c.b.elementId === terminalId);
  if (terminal?.kind !== "terminal" || !feed) throw new Error(`${terminalId} is not a fed terminal`);
  const coil: UnknownRecord = { id: COIL_ID, kind: "coildrill.coil", version: 1, authoredRev: {}, position: terminal.position };
  return {
    ...model,
    elements: { ...model.elements, [COIL_ID]: coil as BimElement },
    connections: [
      ...model.connections.filter((c) => c !== feed),
      { id: asConnectionId("c-coil-in"), a: feed.a, b: { elementId: COIL_ID, end: "coil_in" } },
      { id: asConnectionId("c-coil-out"), a: { elementId: COIL_ID, end: "coil_out" }, b: feed.b },
    ],
  };
}
