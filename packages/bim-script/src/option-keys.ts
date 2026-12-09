/**
 * Compile-time checked runtime guard against misspelled or unsupported option keys
 * on script-kit specs (which escape TypeScript's excess-property check whenever a
 * spec is built in a variable or spread).
 */
export function knownOptionKeys<T extends object>(keys: Record<keyof T, true>): ReadonlySet<string> {
  return new Set(Object.keys(keys));
}

export function assertKnownOptions<T extends object>(
  spec: T,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  const unknown = Object.keys(spec).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown ${label} option${unknown.length > 1 ? "s" : ""} ${unknown.map((key) => `"${key}"`).join(", ")}. ` +
        `Use ${[...allowed].join(", ")}.`,
    );
  }
}
