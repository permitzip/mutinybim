# Code copied from DetailCraft

The 51 files in `app/` come from [DetailCraft](https://github.com/getcadcraft/detailcraft) at commit
`9132fe3c600308cf76a6dc83385851f3b490d6df`, Apache-2.0. `LICENSE-DetailCraft.txt` and `NOTICE` are upstream's own.
The THIRD_PARTY.md that NOTICE names covers other parts of DetailCraft. None of its libraries are here.

- Only `../core.js` may import from this folder. `fabrication-boundary.test.ts` checks it.
- `tools/licenses/copied-code.json` holds each file's upstream path and its SHA-384 as copied, and says what we changed.
- We changed four files: `dimrows.js`, `i18n.js`, `nc1.js` and `pdf.js`. Each change has a "MutinyBIM change" comment.
- `app/lang/en.js` holds the English text these files use, taken unchanged from `app/lang/en.json`.

To take a newer version, copy the same files over these, compare them with the last recorded commit, make the marked
changes again, and record each file (`node tools/licenses/copied-code.mjs --record`).
