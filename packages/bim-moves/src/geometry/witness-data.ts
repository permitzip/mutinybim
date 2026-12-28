// SPDX-License-Identifier: Apache-2.0
/**
 * Validate plain receipt data before any field reads, schema parsing or serialization.
 * Accept records from the script runner's realm and repeated references, but no cycles.
 */
export function isWitnessData(value: unknown): boolean {
  const active = new Set<object>();
  function visit(v: unknown): boolean {
    if (v === null || typeof v === "string" || typeof v === "boolean") return true;
    if (typeof v === "number") return Number.isFinite(v);
    if (typeof v !== "object" || "toJSON" in v || active.has(v)) return false;
    active.add(v);
    const keys = Reflect.ownKeys(v);
    const array = Array.isArray(v);
    if (array) {
      // Dense arrays have just the indexed fields and length. JSON silently drops other claims.
      if (keys.length !== v.length + 1 || keys.pop() !== "length") return false;
    } else {
      const proto: unknown = Object.getPrototypeOf(v);
      if (proto !== null && (typeof proto !== "object" || Array.isArray(proto) || Object.getPrototypeOf(proto) !== null
        || !Object.hasOwn(proto, "constructor") || Object.keys(proto).length)) return false;
    }
    for (const [i, key] of keys.entries()) {
      if (typeof key !== "string" || (array && key !== String(i))) return false;
      const field = Object.getOwnPropertyDescriptor(v, key);
      if (!field?.enumerable || !Object.hasOwn(field, "value") || !visit(field.value)) return false;
    }
    active.delete(v);
    return true;
  }
  try { return visit(value); } catch { return false; }
}
