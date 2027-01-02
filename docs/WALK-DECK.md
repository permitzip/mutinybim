# Present a design in Walk

Open the 3D model, enter **Walk**, then choose **Deck** next to Photo. The
model stays on screen. Walk pauses and highlights the current subject when it
has one. Choose **Expand slide** for wide tables or a larger presentation.
**Explore 3D** releases the camera. Choose **Return to Deck** to pick
up at the same slide position. Escape closes the panel.

## Choose the story

- **Current view** samples the frontmost native elements at nine positions
  across the canvas when you open Deck. Small or obscured objects can fall
  between samples. Close and reopen Deck to resample after moving.
- **Selection** uses the editor selection. **Project** includes public
  determinations, sheet blocks, saved analyses and marked parts.
- Narrow by discipline, section, title, source or ID. Audience choices select
  project sections for owners, engineers or builders. These filters do not
  grant access or change the wording of technical records.
- Editors can **Add design intent**. Check the target and public wording
  before saving. The note becomes a Storybook record in the model.
- Missing values and out-of-date analyses are flagged. Check the source before presenting.
  You can compare incomplete reports locally. Resolve outstanding values
  before pinning or sharing. A CFD study must have a saved analysis
  record or live sheet block to appear.

On Showcase, search Project for `rtu-1`. Compare its design note and selected
part with the load and ventilation tables on M-301 and the energy comparison
on M-330. The Walk introduction is on A-1100.

## Run a meeting

Pin complete slides in speaking order, up to 50. Choose **Play snapshots**
to show the saved text from the revisions you pinned. Back in live mode, the
same source offers a comparison with the first pinned version after a change.
Snapshots keep the text, not historical geometry. Save a print copy before
leaving Walk or changing views. Open the downloaded HTML and print to PDF
to keep a fixed copy. Treat it as project information.

Only the meeting host can **Present this slide**. Check the contents first.
Everyone in the meeting sees the shared page, including guests who join
later. Select each part of a long report to share it. Use **Present next
snapshot** to advance the room through short pinned slides. Browsing the live
model is local. Stop presenting to clear the shared page. A change of host
also clears it.

**Discuss in Meet** posts slide comments, decisions and actions to meeting
chat. Include an assignee in the message for an action. These are discussion
notes, not formal approvals or assigned tasks. Save recent minutes while in
the room. Minutes include Deck entries from the last 100 chat messages that
this browser received. Late joiners have no earlier chat history.

## Try an occupancy change

On a live sheet block, open **What if occupancy changes?** Pick a room and
enter a whole number of people. **Compare** runs the normal room edit on a
temporary model and shows changed report lines. Reports independent of
occupancy can be unchanged. Stored simulations are never rerun by this preview.
No proposed room edit is sent to the server.

For a headless comparison, use `reads: { all: true }` and the following
fragment in a script on Showcase. The `walk-deck` example shows how to add
a public decision and read it back.

```ts
const ids = ["blk-m301-vent"];
const current = documents.walkDeck(ctx, { ids });
const proposed = documents.walkDeck(ctx, {
  ids, occupancy: { spaceId: "sp-104", people: 18 },
});
ctx.report("Outdoor air", {
  revision: current.revision,
  current: current.slide?.text ?? "Missing block",
  proposed: proposed.slide?.text ?? "Missing block",
});
```
