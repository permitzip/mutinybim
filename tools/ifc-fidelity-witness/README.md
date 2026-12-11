# Structured IFC fidelity witness

This opt-in synthetic proof does not run in CI and adds no dependency to MutinyBIM.
It captures an IFC source, the acknowledged in-memory import branch, its receipt,
and a re-export of that branch. An independent IfcOpenShell reader checks the
IFC bodies, typed properties, and relationships. It also checks the landed
native records against separately specified expectations and the exact source
GlobalIds. No project, published document, or IFC implementation is changed.

Run from the repository root with a new output directory. The capture refuses
to overwrite existing evidence. The second command requires IfcOpenShell
in the Python environment (tested with 0.8.5).

```sh
node --import tsx tools/ifc-fidelity-witness/run.ts synthetic-ifc-witness
python tools/ifc-fidelity-witness/verify.py synthetic-ifc-witness
```

| Fixture | The checker distinguishes |
|---|---|
| Native structure | A deck subclass, steel beam section, beam placement at +750 mm, original IFC classes and IDs, and retained world-space bounds. |
| Native rooftop runs | Four duct bodies and their distribution systems, and six connector relations checked by owning product. |
| Foreign structure | A level slab whose bounds match, a raised slab that now lands at its own height (it landed 400 mm low before #700), a source property not carried, and an unknown beam section left linked instead of fabricating its body. |
| Foreign runs | Two converted duct shapes and system memberships, their expected native axes and lack of guessed connections, and a pipe without material that remains linked. |

The checker verifies every captured file against its SHA-256. It also alters
actual IFC data in memory to confirm that a removed port relation, removed
system membership and a 50 mm shift are detected, without changing the saved
artifacts.

This is not a general IFC schema or model equivalence check. Geometry uses
world-space body bounds with a 1 mm tolerance, not whole-surface identity.
Connector comparisons in this corpus are at the owning-product level, not
proof that all connector geometry or attributes agree. An unsupported or linked
item is not a native geometry pass or a zero-valued measurement.
