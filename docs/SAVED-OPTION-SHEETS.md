# Review one saved native option on a sheet

1. Save a named version on the selected native option branch. Open that
   revision and copy `saved-option-sheet` from the script reference. Use the
   selected level and floor IDs, plan/elevation/3D crop, and sheet label. The
   provided crops fit the synthetic example. Review or adjust them on another
   building.
2. Supply the reviewed revision, preview the script, and inspect its four
   editable views and their placements. The script creates a floor plan,
   elevation, 3D view and areas schedule in native records. Apply only after
   review. Save another named version immediately after applying the drawing
   changes and keep both version IDs, the sheet ID, and the reported pairs of
   view and viewport IDs together.
3. An existing authorized sync connection can reopen those records through
   `readSavedOptionSheet`. The connection must be on that exact option branch.
   The two named pins and every sheet member are re-read from history. Between
   those pins the reported new sheet, its views and its viewports must be the
   only element IDs touched. An unlisted edit or wrong placement refuses the
   whole read. This matters when another person advances the branch before the
   drawings are saved.

Ordinary live views remain editable. A later branch-head edit does not rename
or re-place the returned saved records. This is native document evidence,
not a PDF snapshot, page-fit guarantee, plot receipt or public issue. Use the
normal print and issue preflight and issued-file handling for publication. The
saved reader does not open a catalog, change permissions, freeze model
settings, or render historical geometry from partial history records.
