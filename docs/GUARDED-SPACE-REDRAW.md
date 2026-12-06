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

## Generate options while keeping selected spaces

`building.layoutSpaceRegion` translates one explicitly drawn room inside the
reviewed rectangle. It tries up to nine positions at the edges and center,
using the room's existing outline, dimensions and ID. It uses the same native
redraw guard for every choice and returns both accepted options and rejection
reasons. Kept room IDs are explicit and use the same conservative bounds.
A report with no options does not prove that no solution exists.

Run `native-space-region-options` on Showcase. Rerunning the same normalized
input at the same saved revision returns the same output. Copy the accepted
option ID and the returned input digest into the parameters to preview that
one layout. A change to the saved revision or normalized inputs calls for
another review. Applying still requires approval. The other options are
suggestions only and nothing saves them as branches automatically.

This samples translations, not rotation, new room shapes, automatic
adjacencies, or code compliance. Only the named kept rooms are considered.

## Reuse a neutral room-placement family

Use `building.packSpaceFamily` to produce the small versioned JSON policy.
The export accepts only the version, supported engine, anchor pattern
and minimum retained-room count. It cannot export a model ID, geometry,
project names, notes, decisions, receipts or permissions. Save the returned
text independently. `building.readSpaceFamily` verifies its version and
canonical digest before use.

`building.layoutSpaceFamily` binds it to explicit spaces and an outline
region from the target model. It uses the same native redraw guard as
`layoutSpaceRegion`. Only the target-specific application digest from a fresh
review can stage one of the returned IDs. It never transfers an approval
or creates a branch.

Run `space-placement-family` on Showcase. In a separate target, replace the
example's room IDs and rectangle with that model's own inputs. The family
policy stays identical, but the available placements and application digest
are specific to the target model and revision.
