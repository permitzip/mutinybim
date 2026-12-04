# Heavy tier: rebuild Station 9 from its chain steps

Station 9 was built by a chain of generated scripts, run in order, each one seeing the model the last one left. This job reruns the public steps of that chain from an empty model, then runs every step a second time on the result, and compares the outcome with `expected.json`.

```bash
npm ci    # once, Node 22
node node_modules/tsx/dist/cli.mjs benchmarks/station-9/heavy/chain/run-chain.mts /tmp/s9chain
```

It writes `chain-model.json` and `chain-steps.json` to the output folder. Exit codes: 0 matches `expected.json`, 1 differs, 3 setup error or a step refused on its first pass.

## What runs today

**28 of the chain's 30 steps**, from the levels and walls to the bay doors: 6,417 elements, the public export's count, kind for kind. A full rebuild takes about 25 s on a laptop.

| Check | Proves | Expected | Label |
|---|---|---|---|
| elements | The steps build the model | 6,417 | ran (Mac, 3 Dec 2026, `43d4e911`) |
| kinds | Same mix, kind by kind, as the export | as in `expected.json` | ran |
| second pass | Each step is idempotent on its own output | 0 edits, 0 refused | ran |
| matches export | Every element built is in `../../model/` and every exported element is built; each one is identical, or differs only in the form of an internal reference, or only in fields a left-out step writes | 6,139 identical, 278 reference form, 0 left-out fields, 0 not built, 0 unexplained | ran |
| model sha256 | The rebuild is deterministic, byte for byte | `be698fcf…` | ran |

**The two steps left out of the public form**, with the reason, are listed in `expected.json` (`leftOut`): the door hardware and security step and the Division 08 rulings. Neither leaves a trace in the export. The door fire-rating review is in, without its two door hardware group citations (the export drops them too).

**How the steps were made public.** The ported steps differ from the generated originals in their header line, internal file names (a sheet-cell fragment such as `#A101-r02c01` is kept, so references compose and compare as before), first names, and the data the export also drops: 13 planned parts of two coordination-only device types, those two types and one quantity question, the Division 08 value keys, two door hardware group citations in the fire-rating basis, and web links to anything but the tender page (5, in furnishing notes; the LandXML schema namespace stays).

**Reference form.** The export replaced a file name and its fragment together; the steps keep the fragment, and a step that builds a reference at run time keeps whatever it appends. The check compares references with fragments removed, and counts those elements separately (278).

**Long notes.** A text value holds at most 400 characters, so a step runs a long note on into `station9_note_2` to `_4`. The step splits the scrubbed text; the export scrubbed the split text, so the split point can move. The check compares the joined note.

**Runner note.** Each step is loaded as ESM with its kit import pointed at the runner's own copy of `@permitzip/bim-script`. Importing a step's `.ts` file directly gives it a second (CommonJS) copy of the kit, which can't see the running script: level names then stop resolving (`Element Second floor does not exist` in step 5).

## Why it matters

The fast tier checks the finished model. This job checks that the model can be **rebuilt** from scripts by the engine at this commit: an engine change that alters what a step writes shows up as a changed sha, and a step that starts editing its own output shows up on the second pass.
