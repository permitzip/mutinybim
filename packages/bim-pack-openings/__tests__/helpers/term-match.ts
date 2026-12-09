/** The private term matcher the clean-room check uses, in its own module so it can be tested on public decoys. */
export const tokens = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export const norm = (s: string) => s.normalize("NFKC").toLowerCase();

/**
 * A term hits a line when (review fix: the token tests below now apply whatever separators a term is written with):
 * - it appears literally (the only test for a one-token term written with other characters, such as a path
 *   fragment, which would otherwise match the bare word everywhere); or
 * - its letters-and-digits tokens appear in a row; or
 * - its tokens run together equal some run of the line's tokens run together ("DF8" and "D-F8" alike); or
 * - (5 characters or more) its tokens run together appear inside the line's tokens run together.
 * A term that is one number matches only that whole number (batch 10: checked first, so not inside a longer one).
 */
export function termHits(term: string, line: string): boolean {
  const want = tokens(term);
  const have = tokens(line);
  // Batch 10: a one-number term is tested before the literal test, which matched 666 inside 1666.
  if (want.length === 1 && want[0] === term.trim() && /^\p{N}+$/u.test(term.trim())) return have.includes(want[0]!);
  if (line.includes(term)) return true;
  if (want.length === 0) return false;
  if (want.length === 1 && /[^\p{L}\p{N} ._-]/u.test(term)) return false;
  for (let k = 0; k + want.length <= have.length; k++) if (want.every((w, j) => have[k + j] === w)) return true;
  const joined = want.join("");
  for (let k = 0; k < have.length; k++) {
    let run = "";
    for (let m = k; m < have.length && run.length < joined.length; m++) {
      run += have[m];
      if (run === joined) return true;
    }
  }
  return joined.length >= 5 && have.join("").includes(joined);
}
