// SPDX-License-Identifier: Apache-2.0
// OpenFOAM writes decimal/scientific values. JS also accepts empty strings and hex.
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
export function solverNumber(text) {
  const value = Number(text);
  return decimal.test(text) && Number.isFinite(value) ? value : NaN;
}

/** An unrelated log row has no time. A broken step marker must never be skipped. */
export function solverTime(line, previous, history) {
  const marker = /^Time[ \t]*=[ \t]*(.*)$/.exec(line);
  if (!marker) return undefined;
  const value = marker[1].endsWith("s") ? marker[1].slice(0, -1).trimEnd() : marker[1];
  const time = solverNumber(value);
  if (!Number.isFinite(time) || (previous !== undefined && time <= previous)) {
    throw Error(`Invalid or non-increasing ${history} time.`);
  }
  return time;
}
