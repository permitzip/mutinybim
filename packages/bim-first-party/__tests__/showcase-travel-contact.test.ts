/** @jest-environment node */
import { asElementId, isPartModel3, partTravelContact, type BimElement, type ModelState, type PartTypeElement } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";

const model = createShowcaseDemoModel();
const door = model.elements["showcase-hinge-door"];
const stop = model.elements["showcase-hinge-stop"];
if (door?.kind !== "part" || stop?.kind !== "part") throw new Error("Missing Showcase travel fixture");
const type = model.elements[door.typeId];
if (type?.kind !== "part_type") throw new Error("Missing Showcase door type");
const sweep = type.definition.positions!.find(p => p.id === "swing")!.sweep!;

it("certifies the single Showcase leaf against the model and rechecks a relocated stop", () => {
  const hit = partTravelContact(model, door, sweep, 1);
  expect(hit.kind).toBe("contact-bracket");
  if (hit.kind !== "contact-bracket") throw new Error(JSON.stringify(hit));
  expect(hit.obstacleId).toBe(stop.id);
  expect(partTravelContact(model, door, sweep, hit.clearValue).kind).toBe("clear");
  const closer = { ...stop, position: { x: stop.position.x, y: stop.position.y - 150 } };
  const changed = { ...model, elements: { ...model.elements, [stop.id]: closer } };
  const next = partTravelContact(changed, door, sweep, 1);
  expect(next.kind).toBe("contact-bracket");
  if (next.kind === "contact-bracket") expect(next.contactValue).toBeLessThan(hit.clearValue);
});

it("maps a prismatic joint and its stationary obstacle through the placed query", () => {
  const mechanism = type.definition.model;
  if (!mechanism || !isPartModel3(mechanism)) throw new Error("Expected a rigid mechanism");
  const slideType: PartTypeElement = {
    ...type, definition: {
      ...type.definition, model: {
        ...mechanism,
        joints: [{
          id: "slide", name: "Slide", parent: "ground", child: "first", kind: "prismatic",
          axis: { at: { x: 0, y: 0, z: 0 }, along: "x" }, value: { param: sweep.param, scale: 400 }
        }],
      }
    }
  };
  const ahead = { ...stop, position: { x: door.position.x + 1410, y: door.position.y + 20 } };
  const placed: ModelState = {
    ...model, elements: {
      [door.id]: door, [door.typeId]: slideType, [door.levelId]: model.elements[door.levelId]!,
      [stop.id]: ahead, [stop.typeId]: model.elements[stop.typeId]!,
    }
  };
  const hit = partTravelContact(placed, door, sweep, 1);
  expect(hit.kind).toBe("contact-bracket");
  if (hit.kind === "contact-bracket") {
    expect(hit.clearValue).toBeLessThan(210 / 400);
    expect(hit.contactValue).toBeGreaterThan(210 / 400);
  }
});

it("treats a pack's physical kind in the swing as an obstacle, read by its fields and not its name", () => {
  const hit = partTravelContact(model, door, sweep, 1);
  if (hit.kind !== "contact-bracket") throw new Error(JSON.stringify(hit));
  // A synthetic mechanical unit standing where the stop is: the kernel knows it only as a physical pack kind.
  const inSwing = {
    id: asElementId("unit-in-swing"), kind: "equipment", version: 0, authoredRev: {}, levelId: stop.levelId,
    position: { x: stop.position.x, y: stop.position.y }, size: { x: 600, y: 600 }, height: 1200,
  } as unknown as BimElement;
  const changed = { ...model, elements: { ...model.elements, [inSwing.id]: inSwing } };
  expect(partTravelContact(changed, door, sweep, hit.clearValue).kind).not.toBe("clear");
});
