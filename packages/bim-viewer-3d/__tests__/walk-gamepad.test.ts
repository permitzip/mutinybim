/** @mutinybim-bare-kernel Controller input, without a model. */
import * as THREE from "three";
import { DEFAULT_WALKER_BODY } from "@permitzip/bim-kernel";
import { walkTouchEvent } from "../src/walk-keys";
import { GameWalkController } from "../src/game-walk";

const JUMP = 0;
const SPRINT = 10;
const makePad = () => ({ connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) });
type Pad = ReturnType<typeof makePad>;

const original = Object.getOwnPropertyDescriptor(navigator, "getGamepads");
const readPads = jest.fn<(Pad | null)[], []>();
const flight = jest.fn();
const camera = new THREE.PerspectiveCamera();
const floor = new THREE.Mesh(new THREE.BoxGeometry(200, 1, 200));
floor.position.y = -0.5;
floor.updateMatrixWorld();
let walk: GameWalkController;
let pad: Pad;

const run = (seconds: number, hz = 60) => {
  let changed = false;
  for (let i = 0; i < Math.round(seconds * hz); i++) changed = walk.step(1 / hz) || changed;
  return changed;
};
const step = () => walk.step(1 / 60);
const push = (axes: number[], on = pad) => { on.axes = axes; };
const button = (index: number, pressed: boolean, on = pad) => { on.buttons[index]!.pressed = pressed; };
const key = (type: "keydown" | "keyup", code: string) => window.dispatchEvent(new KeyboardEvent(type, { code }));
/** Put a controller in this slot, or take the one there out. */
const plug = (index: number, next: Pad | null) => {
  const pads = [...readPads()];
  pads[index] = next;
  readPads.mockReturnValue(pads);
  window.dispatchEvent(Object.assign(new Event(next ? "gamepadconnected" : "gamepaddisconnected"), { gamepad: { index } }));
};
/** How far from the start, along the floor. */
const gone = () => Math.hypot(camera.position.x, camera.position.z);
const start = (config?: ConstructorParameters<typeof GameWalkController>[0]) => {
  walk?.stop();
  camera.position.set(0, 1.65, 0);
  camera.rotation.set(0, 0, 0);
  walk = new GameWalkController(config);
  walk.start(camera, null, () => [floor], undefined, undefined, undefined, flight);
  step();
};

beforeEach(() => {
  pad = makePad();
  readPads.mockReset().mockReturnValue([pad]);
  Object.defineProperty(navigator, "getGamepads", { configurable: true, value: readPads });
  jest.spyOn(document, "hasFocus").mockReturnValue(true);
  flight.mockClear();
  start();
});
afterEach(() => {
  walk.stop();
  jest.restoreAllMocks();
  if (original) Object.defineProperty(navigator, "getGamepads", original);
  else Reflect.deleteProperty(navigator, "getGamepads");
});

it.each([
  ["forward", [0, -1], ["KeyW"]],
  ["back", [0, 1], ["KeyS"]],
  ["right", [1, 0], ["KeyD"]],
  ["left and forward", [-1, -1], ["KeyA", "KeyW"]],
])("walks %s as far with the stick as with the keys, and no farther with both", (_way, axes, codes) => {
  const travel = (stick: boolean, keys: boolean) => {
    start();
    push(stick ? [...axes, 0, 0] : [0, 0, 0, 0]);
    if (keys) codes.forEach((code) => key("keydown", code));
    run(1);
    codes.forEach((code) => key("keyup", code));
    push([0, 0, 0, 0]);
    return camera.position.clone();
  };
  const byKey = travel(false, true);
  expect(gone()).toBeGreaterThan(2);
  expect(travel(true, false).distanceTo(byKey)).toBeLessThan(1e-9);
  expect(travel(true, true).distanceTo(byKey)).toBeLessThan(1e-9);
});

it("starts from nothing at the edge of the dead zone and walks faster the harder the push", () => {
  const pace = [0.2, 0.21, 0.6, 1].map((hard) => {
    start();
    push([0, -hard, 0, 0]);
    run(2);
    push([0, 0, 0, 0]);
    return gone();
  });
  expect(pace[0]).toBe(0);
  expect(pace[1]).toBeGreaterThan(0);
  expect(pace[1]).toBeLessThan(0.1);
  expect(pace[2]! / pace[3]!).toBeCloseTo(0.5, 5);
});

it("changes nothing while a connected controller rests, even with worn sticks", () => {
  push([0.19, -0.19, 0.19, -0.19]);
  const before = walk.pose();
  expect(run(2)).toBe(false);
  expect(walk.pose()).toEqual(before);
  expect(walk.isSteering()).toBe(false);
  expect(walk.steering()).toEqual({ throttle: 0, steer: 0, brake: false });
});

it.each([30, 60, 144])("looks round 120 degrees a second at %i frames a second, without moving", (hz) => {
  push([0, 0, 1, 0]);
  run(1, hz);
  expect(THREE.MathUtils.radToDeg(walk.pose()!.yaw)).toBeCloseTo(-120, 0);
  push([0, 0, 0, 1]);
  run(0.25, hz);
  expect(THREE.MathUtils.radToDeg(walk.pose()!.pitch)).toBeLessThan(-25);
  expect(gone()).toBe(0);
});

it("limits a slow frame's continuous stick look to the main turning cap", () => {
  push([0, 0, 1, 0]);
  walk.step(0.1);
  const short = walk.pose()!.yaw;
  push([0, 0, 0, 0]);
  start();
  push([0, 0, 1, 0]);
  walk.step(0.25);
  expect(walk.pose()!.yaw).toBeCloseTo(short, 9);
  expect(THREE.MathUtils.radToDeg(short)).toBeCloseTo(-12, 0);
});

it("sprints while the left stick is pressed in, unless this body can't", () => {
  const travel = (sprint: boolean) => {
    push([0, -1, 0, 0]);
    button(SPRINT, sprint);
    run(1);
    push([0, 0, 0, 0]);
    button(SPRINT, false);
    return gone();
  };
  const walked = travel(false);
  start();
  expect(travel(true)).toBeGreaterThan(walked * 1.3);
  start({ abilities: { ...DEFAULT_WALKER_BODY.abilities, sprint: false } });
  expect(travel(true)).toBeCloseTo(walked, 9);
});

it("jumps once for each press", () => {
  button(JUMP, true);
  run(0.2);
  expect(camera.position.y).toBeGreaterThan(1.8);
  expect(walk.isSteering()).toBe(true);
  run(1.5);
  expect(camera.position.y).toBeCloseTo(1.65, 5);
  run(1);
  expect(camera.position.y).toBeCloseTo(1.65, 5);
  expect(flight).not.toHaveBeenCalled();
});

it("flies on a double tap, rises while the button is held and lands on the next", () => {
  const clock = jest.spyOn(performance, "now").mockReturnValue(1000);
  const tap = (at: number, hold = false) => {
    clock.mockReturnValue(at);
    button(JUMP, true);
    step();
    if (hold) return;
    button(JUMP, false);
    step();
  };
  tap(1000);
  tap(1200, true);
  expect(flight).toHaveBeenLastCalledWith(true);
  const low = camera.position.y;
  run(0.5);
  expect(camera.position.y).toBeGreaterThan(low + 0.5);
  button(JUMP, false);
  run(0.5);
  const high = camera.position.y;
  run(0.5);
  expect(camera.position.y).toBe(high);
  tap(5000);
  tap(5200);
  expect(flight).toHaveBeenLastCalledWith(false);
});

it.each(["another slot", "a replacement in the same slot"])("keeps double taps separate across %s", (change) => {
  const clock = jest.spyOn(performance, "now").mockReturnValue(1000);
  const other = makePad();
  if (change === "another slot") plug(1, other);
  step();
  const tap = (on: Pad, at: number) => {
    clock.mockReturnValue(at);
    button(JUMP, true, on);
    step();
    button(JUMP, false, on);
    step();
  };
  tap(pad, 1000);
  if (change !== "another slot") {
    plug(0, null);
    plug(0, other);
    step();
  }
  tap(other, 1150);
  expect(flight).not.toHaveBeenCalled();
  tap(other, 1300);
  expect(flight).toHaveBeenCalledTimes(1);
  expect(flight).toHaveBeenCalledWith(true);
});

it("counts a new controller's first tap when the previous one releases in the same frame", () => {
  const clock = jest.spyOn(performance, "now").mockReturnValue(1000);
  const other = makePad();
  plug(1, other);
  step();
  button(JUMP, true);
  step();

  clock.mockReturnValue(1100);
  button(JUMP, false);
  button(JUMP, true, other);
  step();
  expect(flight).not.toHaveBeenCalled();

  button(JUMP, false, other);
  step();
  clock.mockReturnValue(1250);
  button(JUMP, true, other);
  step();
  expect(flight).toHaveBeenCalledTimes(1);
  expect(flight).toHaveBeenCalledWith(true);
});

function tapSpace(at: number) {
  const down = new KeyboardEvent("keydown", { code: "Space" });
  Object.defineProperty(down, "timeStamp", { value: at });
  window.dispatchEvent(down);
  key("keyup", "Space");
}

it("keeps a keyboard double tap while a controller is connected", () => {
  for (const at of [1000, 1150]) {
    tapSpace(at);
    step();
  }
  expect(flight).toHaveBeenCalledTimes(1);
  expect(flight).toHaveBeenCalledWith(true);
});

it.each(["Space", "the button"])("doesn't take one press that arrives twice for a double tap, %s first", (first) => {
  jest.spyOn(performance, "now").mockReturnValue(1000);
  if (first === "Space") tapSpace(1000);
  button(JUMP, true);
  step();
  if (first !== "Space") tapSpace(1000);
  step();
  expect(camera.position.y).toBeGreaterThan(1.65);
  expect(flight).not.toHaveBeenCalled();
});

it("doesn't pair one controller's mirrored Space with a different controller's button", () => {
  const other = makePad();
  plug(1, other);
  step();
  const clock = jest.spyOn(performance, "now").mockReturnValue(1000);
  tapSpace(1000);
  button(JUMP, true);
  step();
  button(JUMP, false);
  step();
  clock.mockReturnValue(1150);
  button(JUMP, true, other);
  step();
  tapSpace(1150);
  expect(flight).not.toHaveBeenCalled();
});

it("drives with the stick and brakes with the button", () => {
  walk.ride(0);
  push([0.6, -0.6, 0, 0]);
  step();
  const { throttle, steer, brake } = walk.steering();
  expect([throttle, steer]).toEqual([expect.closeTo(0.5), expect.closeTo(-0.5)]);
  expect(brake).toBe(false);
  key("keydown", "KeyW");
  key("keydown", "KeyD");
  button(JUMP, true);
  step();
  expect(walk.steering()).toEqual({ throttle: 1, steer: -1, brake: true });
  key("keyup", "KeyW");
  key("keyup", "KeyD");
});

it("lets go when it is unplugged in mid press, keeps the keys, and then costs a frame nothing", () => {
  push([0, -1, 1, 0]);
  button(JUMP, true);
  key("keydown", "KeyD");
  step();
  expect(walk.steering()).toEqual({ throttle: 1, steer: -1, brake: true });
  plug(0, null);
  step();
  expect(walk.steering()).toEqual({ throttle: 0, steer: -1, brake: false });
  const { yaw } = walk.pose()!;
  readPads.mockClear();
  run(0.5);
  expect(walk.pose()!.yaw).toBe(yaw);
  expect(readPads).not.toHaveBeenCalled();
  key("keyup", "KeyD");
});

/** Held since before the walk could see it: it must do nothing until it is let go and pushed again. */
function waitsForRest() {
  run(0.5);
  expect(walk.isSteering()).toBe(false);
  expect(camera.position.y).toBeCloseTo(1.65, 5);
  push([0, 0, 0, 0]);
  button(JUMP, false);
  step();
  push([0, -1, 0, 0]);
  step();
  expect(walk.isSteering()).toBe(true);
}

it("ignores what was already held when the walk starts", () => {
  push([0, -1, 0, 0]);
  button(JUMP, true);
  start();
  waitsForRest();
});

it("ignores the press that wakes a controller", () => {
  plug(0, null);
  pad = makePad();
  button(JUMP, true);
  plug(0, pad);
  waitsForRest();
});

it("lets go when the window loses focus, and stays let go when it comes back", () => {
  push([0, -1, 0, 0]);
  step();
  expect(walk.isSteering()).toBe(true);
  window.dispatchEvent(new Event("blur"));
  expect(walk.isSteering()).toBe(false);
  waitsForRest();
});

it("lets go when the walk ends", () => {
  push([0, -1, 0, 0]);
  step();
  walk.stop();
  expect(walk.isSteering()).toBe(false);
});

it("ignores a controller while another window has focus", () => {
  jest.mocked(document.hasFocus).mockReturnValue(false);
  push([0, -1, 0, 0]);
  expect(run(1)).toBe(false);
  jest.mocked(document.hasFocus).mockReturnValue(true);
  waitsForRest();
});

it("ignores a controller while a person types", () => {
  const field = document.body.appendChild(document.createElement("input"));
  push([0, -1, 0, 0]);
  step();
  field.focus();
  step();
  expect(walk.isSteering()).toBe(false);
  field.remove();
  run(1);
  waitsForRest();
});

it("follows whichever of two controllers is used, one at a time", () => {
  const other = makePad();
  plug(1, other);
  step();
  push([0, -1, 0, 0], other);
  step();
  expect(walk.steering().throttle).toBe(1);
  push([0, 1, 0, 0]);
  step();
  expect(walk.steering().throttle).toBe(1);
  push([0, 0, 0, 0], other);
  step();
  expect(walk.steering().throttle).toBe(-1);
  push([0, -1, 0, 0], other);
  step();
  expect(walk.steering().throttle).toBe(-1);
});

it("isn't taken over by a second controller lying on its stick", () => {
  const lying = makePad();
  push([0, -1, 0, 0], lying);
  readPads.mockReturnValue([lying, pad]);
  start();
  expect(run(1)).toBe(false);
  push([1, 0, 0, 0]);
  step();
  expect(walk.steering()).toEqual({ throttle: 0, steer: -1, brake: false });
});

it.each([
  ["is gone, whether or not the browser says so", { connected: false }],
  ["has sticks nobody knows apart", { mapping: "" }],
])("ignores a controller that %s", (_why, change) => {
  push([0, -1, 0, 0]);
  step();
  Object.assign(pad, change);
  step();
  expect(walk.isSteering()).toBe(false);
});

it("walks by keyboard where the browser won't allow controllers", () => {
  readPads.mockImplementation(() => { throw new Error("Not allowed"); });
  start();
  key("keydown", "KeyW");
  run(1);
  key("keyup", "KeyW");
  expect(gone()).toBeGreaterThan(2);
});

describe("overlapping Walk controls", () => {
  it.each([
    ["KeyW", 1, 0], ["KeyS", -1, 0],
    ["KeyA", 0, 1], ["KeyD", 0, -1],
  ] as const)("keeps %s moving until both the touch and keyboard let go", (code, throttle, steer) => {
    for (const first of ["touch", "keyboard"]) {
      key("keydown", code);
      window.dispatchEvent(walkTouchEvent("keydown", code, 7));
      const releaseTouch = () => window.dispatchEvent(walkTouchEvent("keyup", code, 7));
      const releaseKey = () => key("keyup", code);
      (first === "touch" ? releaseTouch : releaseKey)();
      expect(walk.steering()).toEqual({ throttle, steer, brake: false });
      (first === "touch" ? releaseKey : releaseTouch)();
      expect(walk.isSteering()).toBe(false);
    }
  });

  it.each(["key", "touch"])("keeps moving after releasing the stick and then the %s", (first) => {
    key("keydown", "KeyW");
    walk.holdDirection("forward", true);
    push([0, -1]);
    step();
    push([0, 0]);
    step();
    const releaseKey = () => key("keyup", "KeyW");
    const releaseTouch = () => walk.holdDirection("forward", false);
    (first === "key" ? releaseKey : releaseTouch)();
    expect(walk.steering().throttle).toBe(1);
    (first === "key" ? releaseTouch : releaseKey)();
    expect(walk.steering().throttle).toBe(0);
  });

  it.each(["key", "touch"])("keeps braking when the %s lets go first", (first) => {
    walk.ride(0);
    key("keydown", "Space");
    window.dispatchEvent(walkTouchEvent("keydown", "Space", 8));
    const releaseKey = () => key("keyup", "Space");
    const releaseTouch = () => window.dispatchEvent(walkTouchEvent("keyup", "Space", 8));
    (first === "key" ? releaseKey : releaseTouch)();
    expect(walk.steering().brake).toBe(true);
    (first === "key" ? releaseTouch : releaseKey)();
    expect(walk.steering().brake).toBe(false);
  });

  it.each(["ShiftLeft", "ShiftRight"])("still sprints with %s held", (keep) => {
    key("keydown", "ShiftLeft");
    key("keydown", "ShiftRight");
    key("keyup", keep === "ShiftLeft" ? "ShiftRight" : "ShiftLeft");
    key("keydown", "KeyW");
    run(1);
    expect(gone()).toBeGreaterThan(6);
  });

  const field = document.createElement("input");
  beforeEach(() => { document.body.append(field); });
  afterEach(() => { field.remove(); });

  it("drops steering, brake and touch on focus before the next frame", () => {
    walk.ride(0);
    key("keydown", "KeyD");
    key("keydown", "Space");
    walk.holdDirection("back", true);
    field.focus();
    expect(walk.steering()).toEqual({ throttle: 0, steer: 0, brake: false });
  });

  it("does not join Space taps across a brief text edit", () => {
    tapSpace(1000);
    field.focus();
    field.blur();
    tapSpace(1100);
    expect(flight).not.toHaveBeenCalled();
    tapSpace(1200);
    expect(flight).toHaveBeenCalledWith(true);
  });

  it("does not join controller taps when focus enters and leaves text between frames", () => {
    const clock = jest.spyOn(performance, "now").mockReturnValue(1000);
    button(JUMP, true);
    step();
    button(JUMP, false);
    step();
    field.focus();
    field.blur();
    clock.mockReturnValue(1100);
    button(JUMP, true);
    step();
    expect(flight).not.toHaveBeenCalled();
  });

  it("does not restart a released direction from keyboard repeat after typing", () => {
    key("keydown", "KeyW");
    field.focus();
    field.blur();
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW", repeat: true }));
    expect(walk.isSteering()).toBe(false);
  });
});
