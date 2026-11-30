import { z } from "zod";

/**
 * What refused a script's step, as data. The sentence stays where it was (the
 * error's `message`, the run result's `message`); this rides beside it so an
 * agent or a check can tell kinds of refusal apart without reading prose.
 *
 * Only the kernel has refusal codes. Every other source says who refused and
 * leaves `code` out: the kit's helpers, the add-ons' reads and the proposers
 * answer in words alone.
 */
export interface ScriptRefusal {
  /**
   * Who said no:
   * - `kernel`: the kernel, deciding the step on the script's working copy.
   * - `kit`: the kit, before the kernel was asked (a command a script can't send).
   * - `read`: an add-on's read (`ctx.read`).
   * - `proposer`: an add-on's proposer (`ctx.propose`).
   * - `reads`: the script asked for something its `reads` doesn't name. The
   *   model may well hold it; the script's slice doesn't.
   */
  readonly source: "kernel" | "kit" | "read" | "proposer" | "reads";
  /** The kernel's refusal code (`already_exists`, `wrong_kind`, `invalid_value`…). Present only when `source` is `kernel`. */
  readonly code?: string;
  /** The elements the refusal is about, by id, as the refuser named them. Empty when it named none. */
  readonly elementIds: readonly string[];
  /** The refused step's number in the run, counting from 1. Present when a step was refused. */
  readonly step?: number;
  /** The refused step's command type (`create_level`), or the read's or proposer's id. */
  readonly command?: string;
}

/** At most this many element ids ride on one refusal; the sentence still names what it names. */
export const MAX_REFUSAL_ELEMENT_IDS = 50;

const SOURCES = ["kernel", "kit", "read", "proposer", "reads"] as const;

/** For reading a refusal that crossed a process boundary (the runner's result line). */
export const scriptRefusalSchema = z.object({
  source: z.enum(SOURCES),
  code: z.string().min(1).max(64).optional(),
  elementIds: z.array(z.string().max(200)).max(MAX_REFUSAL_ELEMENT_IDS),
  step: z.number().int().min(1).optional(),
  command: z.string().min(1).max(200).optional(),
});

/**
 * The refusal an error carries, or undefined: a `ScriptRunError` from a
 * refused step, a `ScriptReadError` from a read beyond the script's reads.
 * An error the script threw itself, or a mistake in the script, carries none.
 * Read by field, not by class, so an error from another realm or another
 * copy of the kit still answers.
 */
export function scriptRefusalOf(err: unknown): ScriptRefusal | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const raw: unknown = Reflect.get(err, "refusal");
  if (typeof raw !== "object" || raw === null) return undefined;
  const ids: unknown = Reflect.get(raw, "elementIds");
  const parsed = scriptRefusalSchema.safeParse({ ...raw, elementIds: Array.isArray(ids) ? ids.slice(0, MAX_REFUSAL_ELEMENT_IDS) : [] });
  if (!parsed.success) return undefined;
  const { source, code, elementIds, step, command } = parsed.data;
  return { source, ...(code !== undefined ? { code } : {}), elementIds, ...(step !== undefined ? { step } : {}), ...(command !== undefined ? { command } : {}) };
}
