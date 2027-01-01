import { z } from "zod";

/** A peer that advertises this stores how a view's walkers are made (`walkProfile` past its first three fields, a guide's avatar); an older one would refuse the view. */
export const VIEW_WALKER_FEATURE = "views:walker";
/** An optional local camera preference, not a different body or shared pose. */
export const VIEW_WALK_BEHIND_FEATURE = "views:walk-behind";
/** Who people look like when they chose nobody. An older page shows them as it always has. */
export const VIEW_WALK_WEAR_FEATURE = "views:walk-wear";

export const WALKER_ABILITIES = ["fly", "sprint", "jump", "climb", "changeSpeed"] as const;
export type WalkerAbility = (typeof WALKER_ABILITIES)[number];

/** The body anyone walks a model with, and the rules it moves by. Lengths are millimetres, speeds and gravity per second. */
export interface WalkerBody {
  readonly eyeHeightMm: number;
  readonly crouchEyeHeightMm: number;
  readonly radiusMm: number;
  /** The highest riser or threshold it steps over. */
  readonly maxStepMm: number;
  /** The highest ledge it pulls itself up onto from the floor. */
  readonly ledgeMm: number;
  readonly walkMmPerSec: number;
  readonly sprintMmPerSec: number;
  readonly crouchMmPerSec: number;
  /** In flight, and in flight with the sprint key held. A view's own walk and sprint are its flight too. */
  readonly flyMmPerSec: number;
  readonly flyFastMmPerSec: number;
  readonly ladderMmPerSec: number;
  /** How fast it leaves the floor in a jump. */
  readonly jumpMmPerSec: number;
  readonly gravityMmPerSec2: number;
  readonly abilities: Readonly<Record<WalkerAbility, boolean>>;
}

/** What people move at in a game, and did everywhere before they walked at a person's pace: its jumps, chases and clocks are made for it. */
export const GAME_PACE = { walkMmPerSec: 3200, sprintMmPerSec: 9600, crouchMmPerSec: 1700 } as const;

/** A standing adult. Walking is a brisk walk and sprinting a fast run, each near the speed the movement drawn for it was recorded at, so neither looks sped up. */
export const DEFAULT_WALKER_BODY: WalkerBody = {
  eyeHeightMm: 1650,
  crouchEyeHeightMm: 1150,
  radiusMm: 320,
  maxStepMm: 450,
  ledgeMm: 2200,
  walkMmPerSec: 1600,
  sprintMmPerSec: 5800,
  crouchMmPerSec: 1000,
  flyMmPerSec: GAME_PACE.walkMmPerSec,
  flyFastMmPerSec: GAME_PACE.sprintMmPerSec,
  ladderMmPerSec: 1400,
  jumpMmPerSec: 3600,
  gravityMmPerSec2: 9810,
  abilities: { fly: true, sprint: true, jump: true, climb: true, changeSpeed: true },
};

const speed = z.number().finite().min(100).max(30_000).optional();
const may = z.boolean().optional();

/**
 * The body a view gives its walkers. What it leaves out is
 * `DEFAULT_WALKER_BODY`'s. `bandsMm` are the heights above the floor where it
 * is tested against walls; without them it is tested near its eyes, as a
 * standing person is. Bounded, so no client works harder for it.
 */
export const walkProfileSchema = z.object({
  eyeHeightMm: z.number().finite().positive().optional(),
  bandsMm: z.array(z.number().finite().nonnegative()).min(1).max(16).readonly().optional(),
  maxStepMm: z.number().finite().nonnegative().optional(),
  crouchEyeHeightMm: z.number().finite().min(100).max(20_000).optional(),
  radiusMm: z.number().finite().min(50).max(2000).optional(),
  ledgeMm: z.number().finite().min(0).max(5000).optional(),
  walkMmPerSec: speed,
  sprintMmPerSec: speed,
  crouchMmPerSec: speed,
  ladderMmPerSec: speed,
  jumpMmPerSec: speed,
  gravityMmPerSec2: z.number().finite().min(500).max(50_000).optional(),
  /** True starts this view's walk from behind the walker, false from their eyes. Left out: the way that person last chose. */
  startBehind: z.boolean().optional(),
  /**
   * Avatars for whoever chose none, by part type id: the model's own, a
   * built-in one, a figure the host offers or a low-poly worker. Each person
   * keeps one of them (`lookFor`). One nobody here has is passed over. Empty:
   * the low-poly workers.
   * Left out: the host's own.
   */
  wear: z.array(z.string().min(1).max(200)).max(16).readonly().optional(),
  abilities: z.object({ fly: may, sprint: may, jump: may, climb: may, changeSpeed: may }).strict().optional(),
}).strict().refine(({ bandsMm, maxStepMm = DEFAULT_WALKER_BODY.maxStepMm }) => !bandsMm || bandsMm.some((h) => h > maxStepMm), {
  message: "At least one walk probe must be above the step limit.",
});
export type WalkProfile = z.infer<typeof walkProfileSchema>;

/** Whether an older peer, which knows only the first three fields and wants them all, would refuse this profile. */
export function walkProfileNeedsWalker({ eyeHeightMm, bandsMm, maxStepMm, startBehind: _startBehind, wear: _wear, ...more }: WalkProfile): boolean {
  return eyeHeightMm === undefined || bandsMm === undefined || maxStepMm === undefined || Object.values(more).some((value) => value !== undefined);
}

/** The one of these looks that is this person's. It goes by who they are, so it is the same in every walk and on everyone's screen. */
export function lookFor(personId: string, looks: readonly string[]): string | undefined {
  // FNV-1a: people whose ids differ in one letter are as likely to differ as any others.
  let hash = 0x811c9dc5;
  for (let i = 0; i < personId.length; i++) hash = Math.imul(hash ^ personId.charCodeAt(i), 0x01000193) >>> 0;
  return looks[hash % looks.length];
}

/** The whole body, with what the view leaves out filled in. `playing`: a game is on, which goes at `GAME_PACE` where the view names no speed. */
export function walkerBody(profile: WalkProfile = {}, playing = false): WalkerBody {
  const std = playing ? { ...DEFAULT_WALKER_BODY, ...GAME_PACE } : DEFAULT_WALKER_BODY;
  const can = profile.abilities ?? {};
  const walkMmPerSec = profile.walkMmPerSec ?? std.walkMmPerSec;
  return {
    eyeHeightMm: profile.eyeHeightMm ?? std.eyeHeightMm,
    crouchEyeHeightMm: profile.crouchEyeHeightMm ?? std.crouchEyeHeightMm,
    radiusMm: profile.radiusMm ?? std.radiusMm,
    maxStepMm: profile.maxStepMm ?? std.maxStepMm,
    ledgeMm: profile.ledgeMm ?? std.ledgeMm,
    walkMmPerSec,
    // A view that only says how fast people walk never has them slow down to sprint.
    sprintMmPerSec: profile.sprintMmPerSec ?? Math.max(std.sprintMmPerSec, walkMmPerSec),
    crouchMmPerSec: profile.crouchMmPerSec ?? std.crouchMmPerSec,
    flyMmPerSec: profile.walkMmPerSec ?? std.flyMmPerSec,
    flyFastMmPerSec: profile.sprintMmPerSec ?? Math.max(std.flyFastMmPerSec, profile.walkMmPerSec ?? 0),
    ladderMmPerSec: profile.ladderMmPerSec ?? std.ladderMmPerSec,
    jumpMmPerSec: profile.jumpMmPerSec ?? std.jumpMmPerSec,
    gravityMmPerSec2: profile.gravityMmPerSec2 ?? std.gravityMmPerSec2,
    abilities: {
      fly: can.fly ?? std.abilities.fly,
      sprint: can.sprint ?? std.abilities.sprint,
      jump: can.jump ?? std.abilities.jump,
      climb: can.climb ?? std.abilities.climb,
      changeSpeed: can.changeSpeed ?? std.abilities.changeSpeed,
    },
  };
}
