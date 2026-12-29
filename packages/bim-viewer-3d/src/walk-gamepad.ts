// SPDX-License-Identifier: Apache-2.0
import { isTyping } from "./walk-keys";

/** Sticks rest a little off centre, more so as they wear. A push this small counts as none. */
const DEAD_ZONE = 0.2;

function stick(value = 0): number {
  const push = Math.abs(value);
  return push > DEAD_ZONE ? (Math.sign(value) * (Math.min(1, push) - DEAD_ZONE)) / (1 - DEAD_ZONE) : 0;
}

/** What a walker asks for with a controller. Sticks run from -1 to 1. The jump button does all that Space does. */
interface PadHeld {
  readonly right: number;
  readonly forward: number;
  readonly lookX: number;
  readonly lookY: number;
  readonly jump: boolean;
  readonly sprint: boolean;
}

const NOTHING: PadHeld = { right: 0, forward: 0, lookX: 0, lookY: 0, jump: false, sprint: false };

/** The walk's sticks and buttons in the browser's standard layout. Null: all at rest. */
function heldOn({ axes, buttons }: Gamepad): PadHeld | null {
  const held = {
    right: stick(axes[0]),
    forward: -stick(axes[1]),
    lookX: stick(axes[2]),
    lookY: stick(axes[3]),
    jump: Boolean(buttons[0]?.pressed),
    sprint: Boolean(buttons[10]?.pressed),
  };
  return Object.values(held).some(Boolean) ? held : null;
}

/** The connected controllers. Only the standard layout says which stick is which. */
function readPads(): (Gamepad | null)[] {
  try {
    return navigator.getGamepads().map((pad) => (pad?.connected && pad.mapping === "standard" ? pad : null));
  } catch {
    // An embedded page may not be allowed to read controllers.
    return [];
  }
}

/** Walk with a game controller. With none connected, a frame makes no browser calls. */
export class WalkGamepad {
  /** As of the last `sample`. */
  held: PadHeld = NOTHING;
  private connected = false;
  /** The controller in use keeps the walk until it is at rest. */
  private slot = -1;
  /**
   * The controllers, by slot, that were at rest since the walk began or was last left. Any other could be held from
   * before, or lying on its stick. Keep one identity per connection, even across
   * idle frames, so a replacement in the same slot cannot finish a double tap.
   */
  private readonly rested: (symbol | undefined)[] = [];

  /** Let go of everything. Each controller must come to rest before it walks again. */
  release(): void {
    this.held = NOTHING;
    this.rested.length = 0;
  }

  /** Watch for controllers until the returned function is called. */
  listen(): () => void {
    const find = () => {
      this.connected = readPads().some(Boolean);
    };
    // The press that wakes a controller isn't meant for the walk, and another one can take over its slot.
    const changed = ({ gamepad }: GamepadEvent) => {
      this.rested[gamepad.index] = undefined;
      find();
    };
    find();
    window.addEventListener("gamepadconnected", changed);
    window.addEventListener("gamepaddisconnected", changed);
    return () => {
      window.removeEventListener("gamepadconnected", changed);
      window.removeEventListener("gamepaddisconnected", changed);
      this.connected = false;
      this.release();
    };
  }

  /** Read the controllers for this frame. Return the controller identity on a jump press. */
  sample(): symbol | undefined {
    const previousJump = this.held.jump ? this.rested[this.slot] : undefined;
    if (!this.connected || !document.hasFocus() || isTyping(document.activeElement)) {
      this.release();
      return undefined;
    }
    let held = NOTHING;
    let slot = -1;
    const pads = readPads();
    this.rested.length = pads.length;
    pads.forEach((pad, i) => {
      const now = pad && heldOn(pad);
      if (!pad) this.rested[i] = undefined;
      else if (!now) this.rested[i] ??= Symbol();
      else if (this.rested[i] && (slot < 0 || i === this.slot)) {
        held = now;
        slot = i;
      }
    });
    this.held = held;
    this.slot = slot;
    const jump = held.jump ? this.rested[slot] : undefined;
    return jump === previousJump ? undefined : jump;
  }
}
