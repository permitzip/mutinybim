# Reviewing native design options

Use the model's existing branch and saved-version workflow. Save a version of
the base model. Start at least two native branches from that exact revision,
edit them normally, and save a named version on each. Reopening an option
means opening its branch and saved version. An edit on a branch after named
save does not change the option previously reviewed.

The script kit's `documents.measureDesignOption(ctx, brief)` reads one
authorized slice. The worked `design-option-brief` example uses Showcase
G-905 and names the exact slab and space IDs in its reads. The same brief can
be run on each option in a session. The helper does not save versions or edit
the model.

For version-pinned reviews, the host can use
`readSavedDesignOptions(base, readers, spec)` from `@permitzip/bim-sync`.
Pass an already-authorized reader for the base and each selected branch. The
reader checks registered version IDs, verifies that each branch starts at the
named base, and reads only the selected site, slab and program-space records
at those revisions. There is no new wire message, grant or merge behavior.
Example input, using the branch and version IDs that the host returned:

```ts
const report = await readSavedDesignOptions(baseReader, readersByModelId, {
  baseModelId,
  frozenBase: { versionId: baseVersion.versionId, revision: baseVersion.revision },
  brief: {
    title: "Office fit-out",
    sources: ["Reviewed program, revision A"],
    envelopeId: "floor-slab",
    levelIds: ["level-one"],
    program: [
      { id: "services-space", label: "Services", minimumArea: measure("area", 4, "m2"),
        priority: "required", retainOutline: true },
      { id: "studio-space", label: "Studio", minimumArea: measure("area", 350, "ft2"),
        priority: "preferred" },
    ],
  },
  options: [
    { branchId: east.branchId, title: "East", saved: eastVersion },
    { branchId: west.branchId, title: "West", saved: westVersion },
  ],
});
```

The review compares the selected slab perimeter and level ID, the site frame,
explicitly retained space outlines, and typed plan-area changes. Ring start
and winding are immaterial. A moved locked outline blocks even if its area is
the same. An unmet required minimum blocks, while a preferred minimum stays
visible without blocking. Missing reads or unsupported geometry do not prove
retention. Name exact level IDs in the brief and script reads to include the
selected level elevations in the lock. A missing named level leaves the lock
unreviewed. The receipt includes a canonical brief digest that changes when
its selected requirements or source references change.

The saved review returns bounded outline evidence. Pass its base and two
authorized option projections to `documents.drawDesignOptionPair` to stage a
comparison sheet through normal preview and approval. The panels use the same
plan bounds, scale, and orientation. If any selected outline is unreadable,
the native frames differ, or the selection includes different levels within
an option, the helper reports why it did not draw. Showcase G-905 demonstrates
a moved flexible room beside a blocked move of a retained room.

This pilot is evidence for **selected plan outlines**. It does not certify
whole-model vertical datum changes, openings and holes, dependent hosts, overlap,
circulation, egress, engineering, or the unchanged state of everything
outside the selection. It does not generate geometry, persist the review
brief as a model record, merge the chosen option, or offer a dedicated
side-by-side viewport. The native saved versions and project permissions
remain authoritative.
