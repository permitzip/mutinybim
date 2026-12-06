# Redraw selected native spaces inside a reviewed region

`building.redrawSpaceRegion` reviews replacement outlines for up to eight
drawn native spaces on one level. Supply a rectangle in model plan coordinates
and optionally name the drawn spaces that must be kept. Both the existing and
replacement outline have to fit in the rectangle.

The method reports its selected change IDs without editing unless the script
requests `stage: true`. Staging is a normal script preview. It does not write
without approval. When applied, the native command checks the exact model ID
and saved revision again, and refuses edits, removals or new connections
outside the selected scope. A changed input needs a new review. This remains
true when the script was previewed on a partial read slice.

The selected kept-space extents are conservative rectangular keep-outs.
Touching edges are allowed, positive overlap is not. Replacement extents
also cannot overlap each other. This intentionally rejects some layouts with
interlocking nonrectangular spaces. It does not check unselected space
overlaps, access, egress, vertical clearances, or engineering assumptions.
Traced, typed, linked, and automatically bounded spaces are not eligible for
this drawer. It does not generate geometry on its own.

Run `guarded-space-redraw` on Showcase. G-907 shows the outside proposal
being refused and the accepted preview selecting only the Plotter space. Set
`stage_redraw: true` to preview the permitted change for normal approval.
