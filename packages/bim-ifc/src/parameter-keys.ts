import { UNMAPPED_PARAMETER_SET, type PropertyBag } from "./properties";

/**
 * The key beside a part parameter's value (#135 step 5). A value is written
 * under its parameter's label, and a label is not a key, so the file also
 * says which parameter each value is of: its stored name, its kind and the
 * unit it stores, as the kernel's parameter definition has them. That is all
 * of the definition the file carries; choices and limits stay with the part
 * library.
 *
 * Where the key lives is decided here and nowhere else: one optional set on
 * the same object, `MutinyBIM_ParameterKeys`, with one text property per
 * value, named by the value's label, reading `name;kind;unit`. A value that
 * sits in another set than `MutinyBIM_Parameters` adds `;set;property`, so
 * the key finds it. Two parameters of one object may share a label (one in a
 * standard set, one in `MutinyBIM_Parameters`): the second key is then named
 * `label [name]` and says where its value is, so neither overwrites the other.
 * The export writes a key through `putParameterKey` and the
 * reader finds them through `parameterKeys`; moving the key (to the
 * property's own `Specification`, say) changes these two functions.
 */

export const PARAMETER_KEYS_SET = "MutinyBIM_ParameterKeys";

/** What a key says of the parameter a value is of. */
export interface ParameterKey {
  /** The parameter's stored name (`bus_rating`). */
  readonly name: string;
  /** The kernel's kind of parameter (`number`, `length`, `angle`, `text`, `boolean`, `choice`, `material`). */
  readonly kind: string;
  /** The unit the parameter stores a number in, as its definition names it (`a`, `mm`, `kW`). */
  readonly unit?: string;
  /** What a person calls the parameter. */
  readonly label: string;
}

/** The set and property a value is in. */
export interface ValuePlace {
  readonly set: string;
  readonly name: string;
}

const SEPARATOR = ";";

/** Write the key of the value at `at`, in the same bag (the same object). */
export function putParameterKey(bag: PropertyBag, at: ValuePlace, key: ParameterKey): void {
  const words = [key.name, key.kind, key.unit ?? ""];
  // A label another parameter's key already has: this key takes a name of its own, and says where its value is.
  const taken = bag.psets.get(PARAMETER_KEYS_SET)?.has(key.label) ?? false;
  if (taken || at.set !== UNMAPPED_PARAMETER_SET || at.name !== key.label) words.push(at.set, at.name);
  bag.set(PARAMETER_KEYS_SET, { kind: "text", name: taken ? `${key.label}${ownSuffix(key.name)}` : key.label, value: words.join(SEPARATOR) });
}

/** What a key's name ends with when its label alone was already another key's. */
const ownSuffix = (name: string): string => ` [${name}]`;

/** One property of an object as the reader hands it over: its set, its name and its value when that is text. */
export interface KeyCandidate {
  readonly set: string;
  readonly name: string;
  readonly text: string | null;
}

/**
 * The keys one object carries, by the place of the value each is for. `properties` are every property of the
 * object's sets; the ones that aren't keys are ignored. A key that can't be read is skipped: its value then has none.
 */
export function parameterKeys(properties: Iterable<KeyCandidate>): (at: ValuePlace) => ParameterKey | null {
  const byPlace = new Map<string, ParameterKey>();
  for (const p of properties) {
    if (p.set !== PARAMETER_KEYS_SET || p.text === null) continue;
    const [name, kind, unit, set, ...rest] = p.text.split(SEPARATOR);
    if (!name || !kind) continue;
    const place = set ? { set, name: rest.join(SEPARATOR) } : { set: UNMAPPED_PARAMETER_SET, name: p.name };
    const suffix = ownSuffix(name);
    const label = set && p.name.endsWith(suffix) && p.name.length > suffix.length ? p.name.slice(0, -suffix.length) : p.name;
    byPlace.set(`${place.set}\n${place.name}`, { name, kind, ...(unit ? { unit } : {}), label });
  }
  return (at) => byPlace.get(`${at.set}\n${at.name}`) ?? null;
}

/** Whether a set is the keys' own (never read as values). */
export function isParameterKeysSet(name: string): boolean {
  return name === PARAMETER_KEYS_SET;
}
