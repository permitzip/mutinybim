import type { PartTypeDefinition } from "@permitzip/bim-kernel";
import type { Wardrobe } from "./walk-avatars";
import type { WalkCrowd } from "./walk-crowd";
import type { Figure } from "./walk-figure";
import { lowPolyFor } from "./walk-low-poly";
import { PersonFigure, type Person } from "./walk-person";

/** What isn't drawn yet (its shapes are being made, or its files are loading) is asked for again this often. */
const AGAIN_SECONDS = 0.25;
/** Nobody is seen for at most this long while who they are is on its way. After that one of the low-poly workers stands in. */
const SOON_SECONDS = 4;

/**
 * What one person in a walk is seen as, for themselves and for everyone else.
 * They come in as who they are, or as nobody for the moment that takes, never
 * as somebody else first. Where that can't be had or drawn, they are one of the
 * low-poly workers. Later they stay as they were until the next is ready.
 */
export class Dressing {
  /** Null: there is nobody to see yet. */
  figure: Figure | null = null;
  /** What the figure is made of. Null for a low-poly worker, whose name `stands` has. */
  private of: PartTypeDefinition | null = null;
  private stands: string | null = null;
  /** What they wear, or wait for, which stays made while they do. */
  private wants: PartTypeDefinition | null = null;
  private release: (() => void) | null = null;
  private again = 0;
  private waited = 0;

  constructor(private readonly person: Person & { readonly id: string }, private readonly wardrobe?: Wardrobe, private readonly crowd?: WalkCrowd) {}

  get wears(): PartTypeDefinition | null {
    return this.wants;
  }

  /** `said`: who they say they are. True when they are now seen as something else. */
  step(seconds: number, said: string | undefined): boolean {
    const { wardrobe, person } = this;
    const id = wardrobe ? wardrobe.lookOf(person.id, said) : said;
    const wants = wardrobe?.wearable(id) ?? null;
    if (wants !== this.wants) {
      this.keep(wants);
      this.again = 0;
    }
    this.again -= seconds;
    if (!this.figure) this.waited += seconds;
    if (wants) {
      if (this.figure && this.of === wants) return false;
      if (this.again <= 0) {
        this.again = AGAIN_SECONDS;
        const worn = wardrobe?.figure(wants);
        if (worn) return this.put(worn, wants, null);
      }
    }
    const coming = (wants !== null && (this.figure !== null || !wardrobe?.cantMake(wants))) || (wardrobe !== undefined && (id === undefined || wardrobe.awaits(id)));
    if (coming && (this.figure || this.waited < SOON_SECONDS)) return false;
    const look = wardrobe?.standIn(person.id, id) ?? lowPolyFor(person.id);
    return this.stands !== look && this.put(new PersonFigure({ ...person, look }, this.crowd), null, look);
  }

  private put(next: Figure, of: PartTypeDefinition | null, stands: string | null): true {
    this.figure?.dispose();
    this.figure = next;
    this.of = of;
    this.stands = stands;
    this.waited = 0;
    return true;
  }

  /** Claimed before the last is given up: it can be the same. */
  private keep(wants: PartTypeDefinition | null): void {
    const claim = (wants && this.wardrobe?.claim(wants)) || null;
    this.release?.();
    this.release = claim;
    this.wants = wants;
  }

  /** Nobody looks for now. What they wear stays made, so they are themselves at once when somebody does. */
  undress(): void {
    this.figure?.dispose();
    this.figure = this.of = this.stands = null;
    this.again = this.waited = 0;
  }

  dispose(): void {
    this.undress();
    this.keep(null);
  }
}
