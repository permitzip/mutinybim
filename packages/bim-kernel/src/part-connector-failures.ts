import type { FormulaError } from "./part-model/formula";
import type { ResolvedConnector, Vec3 } from "./parts";

/**
 * What of a resolved connector has no answer. `parts.ts` records it when it works a connector out and `part-mount.ts`
 * carries it through a turn, so it sits below both and imports neither at runtime.
 */
const connectorFailures = new WeakMap<ResolvedConnector, readonly FormulaError[]>();
const NO_FAILURES: readonly FormulaError[] = [];

/** Why each value of a resolved connector that has no answer has none. */
export function connectorFormulaFailures(c: ResolvedConnector): readonly FormulaError[] {
  return connectorFailures.get(c) ?? NO_FAILURES;
}

/** `c`, recorded as having these values with no answer. */
export function withConnectorFailures(c: ResolvedConnector, failed: readonly FormulaError[]): ResolvedConnector {
  connectorFailures.set(c, failed);
  return c;
}

/** `c` with its place and facing turned. What can't be worked out stays so, and the rest is as it was. */
export function turnedConnector(c: ResolvedConnector, turn: (v: Vec3) => Vec3): ResolvedConnector {
  const failed = connectorFailures.get(c);
  if (!failed) return { ...c, position: turn(c.position), direction: turn(c.direction) };
  const { position, direction, ...rest } = Object.getOwnPropertyDescriptors(c);
  const out = Object.defineProperties({}, {
    ...rest,
    direction: { ...direction, value: turn(c.direction) },
    position: position.get ? position : { ...position, value: turn(c.position) },
  }) as ResolvedConnector;
  return withConnectorFailures(out, failed);
}
