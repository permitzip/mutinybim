# Review coordination across models and dates

A milestone pins a named set of local Mutiny model snapshots to a shared
coordinate frame. You can compare milestones without updating the author's
drawings or the model open in the editor. This workflow does not link hosted
projects, issue sheets, verify a designer's approval or infer actual progress.

## Prepare a milestone

1. Save each discipline's head as its own native `.model.json` file. For each
   file, record its model ID, revision and lowercase SHA-256 of the file bytes.
   Export again to get a new revision. Do not edit the existing file in place.
2. Make a milestone plan. It names one project, coordinate frame, milestone and
   review date. Give each source a stable ID, its file digest and its reviewed
   origin/rotation in the common **local** frame. Keep projected survey
   coordinates in the site's coordinate record rather than in mesh vertices.
   Give each selected element a stable milestone member ID and mark it
   `linked`, `provisional` or `reviewed`. A reviewed member needs an evidence
   reference. Document both the coordinate review and the element review.
3. Keep activities and field observations in different lists. A planned
   activity names start and finish dates and its members. An observation names
   one member, a date, an observed state and an evidence reference. With no
   observation, actual progress is unknown, even after the planned finish.

Use the local CLI:

```text
mutiny coordinate preview plan.json --out concept.json
mutiny coordinate preview next-plan.json --previous concept.json --out coordinated.json
mutiny coordinate stages coordinated.json --sources sources.json --json
mutiny coordinate frame coordinated.json --sources sources.json --date 2027-01-15 --mode observed --confirm <review-digest> --out observed.glb
```

`sources.json` maps each source ID to its relative native-model filename.
`stages` proposes planned activities from exact snapshots that contain dated
construction stages. It does not update the plan. `frame` checks the exact
review digest and snapshots before producing a GLB and adjacent JSON
receipt. The receipt names unavailable geometry. Neither file overwrites a
previous output.

## Inspect in the editor

In the Building Model editor, open **Manage → Coordination playback**.
Choose one or more milestone receipts from the same project and frame, then
choose their model files. Files are read in this tab, not uploaded. The editor
matches source bytes by digest and reports unavailable sources by name.

Select a milestone and press **Prepare local view**. Inspect all coordinated
geometry, planned geometry due by a selected date, or geometry with a dated
site observation. Use the date field or play through the milestone's event
dates. The source and activity table stays available when the browser cannot
render 3D. Reopen a previous milestone using the exact files for that milestone.

The local playback preview accepts up to 1,500 selected members and 128 MB of
snapshots. Use the CLI for larger frames. Missing, linked or provisional
geometry is not a clearance or sign-off.
