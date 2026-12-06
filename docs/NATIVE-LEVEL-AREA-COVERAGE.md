# Area across selected saved native levels

`building.levelAreaCoverage` measures plan area on explicitly selected
saved native levels. Supply their actual IDs and the slab and room IDs
you want counted. Use the existing level's datum and a unique elevation
for each row. A declared basement must lie below the supplied native
datum. Setback and mezzanine are caller-declared roles, not code classifications.

Gross footprint is the union of supplied outer slab rectangles on that
level. Net floor area subtracts each slab's own rectangular holes, then
unions the remaining slab area. Another slab may cover part of a hole.
A slab intersection and an overlapping room claim are each counted once
in their separate evidence values. Room coverage means only the selected
rooms' intersection with net floor; it is not legal usable or rentable area.

Stacked area adds the unique floor levels. Plan projection unions those
levels' net shapes again, without counting vertically repeated footprint
twice. Unsupported geometry, unread inputs, different level references,
or coincident selected elevations yield not checked instead of zero.
The existing rectangular coverage uses the same production sweep. The
independent reference and formal witness are not a proof of this rollup.

No changes are made to the model. This does not infer a floor's boundary,
regulatory floor area, structural capacity or which spaces should count.
