// Preserve known row types when checking a readonly list. Entries from
// untyped sources stay unknown until the caller checks them.
export const isReadonlyArray: (value: unknown) => value is readonly unknown[] = Array.isArray
