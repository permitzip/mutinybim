// SPDX-License-Identifier: Apache-2.0
import { add, exactly, middle, mul, sub, type Interval } from "../interval";

/** `terms · x` is at least `least`, or equal to it when `exact`. */
export interface LinearRow { readonly terms: readonly Interval[]; readonly least: Interval; readonly exact?: boolean }
export interface SureMost {
  /** No x inside the box that keeps every row gives more than this. */
  readonly most: number;
  /** The x the search found, within rounding of `most`. A guide only: nothing rests on it. */
  readonly at: readonly number[];
}

const TOL = 1e-11;
const MAX_PIVOTS = 5000;
const at = (row: readonly number[], i: number): number => row[i] ?? 0;

/**
 * The most a weighted total of x can be, over every x in a box that keeps some linear rows.
 *
 * An ordinary simplex search in floating point picks a multiplier for each row. The answer doesn't rest on that search:
 * for any multipliers y, total·x = (total - y·A)·x + y·(A x), and the box and the rows bound both terms. That sum is worked
 * in outward-rounded intervals, so poor multipliers could only make the answer looser, never wrong. The idea is from
 * Neumaier and Shcherbina, "Safe bounds in linear and mixed-integer linear programming" (2004).
 *
 * Null when the search finds no x that keeps the rows. That is a finding in floating point, not a proof.
 */
export function openSureMost(box: readonly Interval[], rows: readonly LinearRow[]): ((total: readonly number[]) => SureMost) | null {
  // x = lo + span * t, with t from 0 to 1.
  const span = box.map(([lo, hi]) => hi - lo), n = box.length;
  const limited = [
    ...rows.map(({ terms, least, exact }) => {
      const a = span.map((s, j) => middle(terms[j] ?? [0, 0]) * s);
      const need = middle(least) - box.reduce((sum, [lo], j) => sum + middle(terms[j] ?? [0, 0]) * lo, 0);
      // Sized by what the row adds up, not by what is left over: for a range with no width that is only rounding.
      const size = Math.max(Math.abs(need), ...box.map(([lo, hi], j) => Math.abs(middle(terms[j] ?? [0, 0])) * Math.max(Math.abs(lo), Math.abs(hi))));
      // Written as `sign * a · t + slack = sign * need`, its right side never negative.
      const sign = (need > 0 ? 1 : -1) / (size > 1e-100 ? size : 1);
      return { a: a.map(v => v * sign), need: need * sign, slack: exact ? 0 : need > 0 ? -1 : 1, sign };
    }),
    ...span.map((_, j) => ({ a: span.map((_, k) => (k === j ? 1 : 0)), need: 1, slack: 1, sign: 0 })),
  ];
  const m = limited.length, width = n + 2 * m;
  // Columns: t, one slack a row, one stand-in a row, then the right side. A row starts on its slack, or on its stand-in.
  const table = limited.map(({ a, need, slack }, i) => {
    const row = [...a, ...Array<number>(2 * m).fill(0), need];
    row[n + i] = slack;
    row[n + m + i] = 1;
    return row;
  });
  const basis = limited.map(({ slack }, i) => (slack === 1 ? n + i : n + m + i));

  const pivot = (gains: number[], r: number, c: number): void => {
    const row = table[r] ?? [], by = at(row, c);
    for (let j = 0; j <= width; j++) row[j] = at(row, j) / by;
    for (const other of [...table, gains]) {
      const f = at(other, c);
      if (other === row || f === 0) continue;
      for (let j = 0; j <= width; j++) other[j] = at(other, j) - f * at(row, j);
    }
    basis[r] = c;
  };
  /** What each column still adds to the total once the basis is taken out of it. */
  const gainsOf = (weigh: (column: number) => number): number[] => {
    const gains = Array.from({ length: width + 1 }, (_, j) => (j === width ? 0 : weigh(j)));
    table.forEach((row, i) => {
      const f = weigh(basis[i] ?? 0);
      if (f !== 0) for (let j = 0; j <= width; j++) gains[j] = at(gains, j) - f * at(row, j);
    });
    return gains;
  };
  const climb = (gains: number[]): void => {
    // Bland's rule: the first column that helps, and the first row that stops it. It never cycles.
    for (let turn = 0; turn < MAX_PIVOTS; turn++) {
      const c = gains.findIndex((g, j) => j < n + m && g > TOL);
      if (c < 0) return;
      let r = -1, least = Infinity;
      table.forEach((row, i) => {
        if (at(row, c) <= TOL) return;
        const ratio = at(row, width) / at(row, c);
        if (ratio < least - TOL || ratio <= least + TOL && at(basis, i) < at(basis, r)) { r = i; least = Math.min(least, ratio); }
      });
      if (r < 0) return;
      pivot(gains, r, c);
    }
  };

  const standIns = gainsOf(j => (j >= n + m ? -1 : 0));
  climb(standIns);
  if (at(standIns, width) > 1e-8) return null;
  basis.forEach((b, r) => {
    if (b < n + m) return;
    const c = (table[r] ?? []).findIndex((v, j) => j < n + m && Math.abs(v) > 1e-9);
    if (c >= 0) pivot(standIns, r, c);
  });

  return total => {
    const gains = gainsOf(j => (j < n ? at(total, j) * at(span, j) : 0));
    climb(gains);
    const y = rows.map(({ exact }, i) => {
      const factor = -at(gains, n + m + i) * (limited[i]?.sign ?? 0);
      return exact ? factor : Math.min(0, factor);
    });
    let sum: Interval = [0, 0];
    box.forEach((range, j) => {
      let left = exactly(at(total, j));
      rows.forEach(({ terms }, i) => { left = sub(left, mul(exactly(at(y, i)), terms[j] ?? [0, 0])); });
      sum = add(sum, mul(left, range));
    });
    rows.forEach(({ least }, i) => { sum = add(sum, mul(exactly(at(y, i)), least)); });
    const found = Array<number>(n).fill(0);
    basis.forEach((b, r) => { if (b < n) found[b] = at(table[r] ?? [], width); });
    return { most: sum[1], at: box.map(([lo], j) => lo + at(found, j) * at(span, j)) };
  };
}
