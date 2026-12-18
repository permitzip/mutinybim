/**
 * A route's `fittings` as a script writes them, for refusals that suggest one:
 * `fittings: { elbow_round: { family: "duct.elbow.round_smooth" } }`. A choice
 * is always an object with its family (and parameters when they matter), never
 * the family's id alone, so the words can be pasted into a route as they are.
 */
export interface FittingChoiceWords {
  readonly slot: string;
  readonly family: string;
  readonly params?: Readonly<Record<string, number | string>>;
}

function valueWords(v: number | string): string {
  return typeof v === "string" ? JSON.stringify(v) : String(v);
}

/** `{ family: "duct.elbow.round_smooth", params: { r_over_w: 1 } }`. */
export function fittingChoiceWords(choice: Omit<FittingChoiceWords, "slot">): string {
  const params = choice.params && Object.keys(choice.params).length > 0
    ? `, params: { ${Object.entries(choice.params).map(([k, v]) => `${k}: ${valueWords(v)}`).join(", ")} }`
    : "";
  return `{ family: ${JSON.stringify(choice.family)}${params} }`;
}

/** `fittings: { elbow_round: { family: "duct.elbow.round_smooth" }, elbow_rect: { … } }`. */
export function routeFittingsWords(choices: readonly FittingChoiceWords[]): string {
  return `fittings: { ${choices.map((c) => `${c.slot}: ${fittingChoiceWords(c)}`).join(", ")} }`;
}
