# @permitzip/bim-pack-structural

The MutinyBIM Structural pack (namespace `struct`). Apache-2.0, private, version 0.1.0.

## What it proves

That a whole discipline can be added to MutinyBIM as a pack, through the add-on
contract only, with **no kernel edits**. It imports `@permitzip/bim-pack`,
`@permitzip/bim-units`, zod and the kernel's published subpaths, nothing else
(`packages/bim-kernel/__tests__/c5k-proof-pack-isolation.test.ts`).

## What it contributes

- **Classes** with IFC 4.3 hints: steel beams (`IfcBeam` BEAM) and columns
  (`IfcColumn` COLUMN) placed along lines, pad footings (`IfcFooting`
  PAD_FOOTING) at points, roof and floor decks (`IfcSlab` ROOF / FLOOR) over
  areas with a span direction.
- **A wide-flange catalogue** (eight W-shapes, AISC Manual 16th Ed. Table 1-1,
  not yet checked against the printed table), Ix and Sx as typed quantities.
- **Parameters** (section, steel grade, live load use) on the parameter-set
  point, so the Inspector, schedules, agent tools and IFC export offer them.
- **Live load by use**: a `struct.live_load` space-use rate (psf over area),
  its value on the built-in office, corridor, retail and storage uses, and a
  roof use; ASCE 7-22 Table 4.3-1, unreduced.
- **Tributary areas** as a derived-zone rule (`struct.tributary`) with a
  dependency signature, and a `struct.tributary` zone purpose.
- **The gravity load path**: a `struct.gravity_load` service row and a
  network-to-total adapter (`struct.load_path`); the kernel walks and totals
  reactions down deck → beam → column → footing (`serviceNetworkTotals`), by
  load case (dead, live, equipment). Beams expose separate live-load and
  combined service-load elastic deflections and calculated span-to-deflection
  ratios when explicit E and catalogue strong-axis Ix are available.
- **A lint rule** (`struct.footing_unsupported`) and **a calc**
  (`struct.simple_beam`: reactions, largest moment, utilisation and, given
  E and I, the largest elastic deflection and where it is).
- **A prestressed member calc** (`struct.prestressed_member`, #1224): a
  simply supported pretensioned member (double tee, inverted tee, rectangular
  or L beam) with or without a composite topping, to ACI 318-19: strand
  stresses (Table 20.3.2.5.1), stresses at transfer (24.5.3) and service with
  the Class U / T / C (24.5.2, 24.5.4), φMn with the approximate fps
  (20.3.2.3.1) against Mu from given load factors, 1.2 Mcr (9.6.2), simplified
  shear at h/2 (Table 22.5.6.2), camber with Martin's long-time multipliers as
  the PCI Design Handbook tabulates them and live-load deflection (Table
  24.2.2). The same check is a live calculation sheet block
  (`CALC_SHEET_POINT`) that reads the span from a beam subject and, unless
  given, the live load from the gravity load path. Needs licensed review.

## Steel shapes catalogue

Typed section properties for every shape family of the AISC Shapes Database
(v16.0, which its readme states is consistent with the AISC Steel Construction
Manual, 16th Edition, 1st printing): `W`, `M`, `S`, `HP`, `C`, `MC`, `L`,
`2L`, `WT`, `MT`, `ST`, `HSS` (rectangular, square and round) and `PIPE`,
2299 shapes in all. It lives in `src/steel-catalogue/` and holds section
properties only: yield and tensile strength, modulus of elasticity and code
criteria are other records, and nothing here assigns one from a designation.

**Support by family** (catalogue means the property record and lookup; the
other columns are what already existed and were not changed):

| Family | Catalogue | Modeled geometry | IFC profile | Strength check |
| --- | --- | --- | --- | --- |
| W | yes | the eight bundled rows only (`sectionById`) | as before | none yet |
| M, S, HP, C, MC, L, 2L, WT, MT, ST, HSS, PIPE | yes | none | none | none |

A catalogue shape does not resolve through `sectionById` or
`memberSectionById`, so no model, drawing, schedule, load path or IFC result
changes because the catalogue exists. Drawing a new family is its own change.

**Getting the catalogue.** The package ships the schema, the importer and the
lookup; the shape data is imported on your computer from the AISC workbook:

```bash
node --import tsx tools/steel-shapes/import-aisc-shapes.ts path/to/Aisc-shapes-database-v16.0.xlsx \
  --report .steel-catalogue/summary.json
```

The import checks the header against the property glossary, refuses (and
writes nothing) on any blank cell, unknown family, missing or unexpected
property for a family, duplicate designation, or customary/metric cell that is
a dash in one block and a number in the other, and prints a summary: row
reconciliation, unique designations, the HSS forms, double-angle
configurations, how many metric cells agree with the converted customary cells
to the printed precision, and tabulated identities (`Ix = A·rx²`,
`ho = d − tf`, `rts²`). It writes `.steel-catalogue/aisc-shapes.json`
(git-ignored). Pass `--attest "<note>"` only after someone has checked the
values against the printed tables; an import is otherwise `unverified`.

**Using it.**

```ts
import { loadSteelCatalogue } from "@permitzip/bim-pack-structural";

const catalogue = loadSteelCatalogue(JSON.parse(readFileSync(".steel-catalogue/aisc-shapes.json", "utf8")));
const req = catalogue.require("W16X26", ["d", "tf", "Zx", "Cw"], { verified: true });
if (!req.ok) return incomplete(req.message); // names each property and why: unknown, not_applicable, not_tabulated, unverified
const { Zx } = req.values; // { quantity (typed), raw ("38.4" as the source writes it), unit: "in3", verified, source }
```

- A **designation** is found by the manual label (`HSS10X8X1/4`), the EDI name
  (`HSS10X8X.250`) or either metric name, ignoring case, spacing and `×`. A
  manual label always finds its own shape. Any other name two shapes answer to
  (the source has two pipe names that do) is refused with both candidates.
- **One shape, two unit blocks.** The source's metric columns describe the same
  shape; they are kept as text beside the customary value and compared, never
  imported as a second shape. Values are stored as the source writes them
  (three significant digits) and typed through `@permitzip/bim-units`; the
  warping constant has its own kind, `warping_constant` (`mm6`, `cm6`, `in6`).
- **Not applicable is not zero.** The source's dash means a property does not
  apply to the shape; it is not stored, and asking for it refuses by name. Only
  the properties a family uses are required (`STEEL_FAMILY_SPECS`; an HSS adds
  `HSS_FORM_SPECS` for its form).
- **Double angles** keep their back-to-back spacing and orientation
  (`parseDoubleAngle`): equal legs, long legs back to back (`LLBB`), short legs
  back to back (`SLBB`), each spacing a shape of its own.
- **Validation status.** Imported values are unverified until attested. The
  importer's cross-checks are consistency checks between two blocks of one
  source, not a comparison with the printed Manual. Known source differences
  are listed in the import summary rather than corrected.
- `T_F` is the source's special-note flag, kept as given (`specialNote`): for
  `W` and `WT` it marks a flange thicker than 2 in., for `M` and `MT` a sloped
  flange. It is `null` for families that do not carry it.

A strength check asks for the properties it needs through `require`, turns a
refusal into an incomplete result (never a pass), and brings its own material
and criteria records.

## Limits

- One service-level load case. No load factors or combinations (scenarios,
  round 6), no live-load reduction, no lateral loads.
- Deflection only when both E and I are given (never a default): elastic
  bending, constant EI, small deflections, no shear deformation, positive
  down. Live deflection uses the modeled live load only; total deflection uses
  dead + live + equipment. Ratios are calculated L/Δ values, not code limits.
  Missing stiffness omits deflection values. A beam carrying no live-loaded deck
  reports zero live deflection; a beam carrying a deck with missing or unknown
  occupancy omits live deflection and reports incomplete live loading rather
  than reporting zero. No deflection limit is checked.
- One-way rectangular decks; beams square to the span; simple spans only.
- Footing and deck self-weight are not counted.
- `struct.prestressed_member`: gross (uncracked) sections; a lump-sum
  long-term loss with elastic shortening computed; one depression point at
  midspan or straight strands; normalweight concrete; no Vci / Vcw, stirrup
  design, horizontal shear at the topping, strain compatibility, mild steel,
  sections inside the development length, ledges, bearing, connections or
  handling. Section properties are typed until precast sections are in the
  catalogue (#1209); load factors are plain numbers (no combination engine).
- Beam ends are network nodes of their own (`<beamId>@start`), because one
  edge factor can't split a beam's loads case by case. Open gaps are listed in
  the internal design note, "Foundation gaps found".
